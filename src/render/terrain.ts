import * as THREE from 'three/webgpu';
import { abs, cameraPosition, clamp, color, cross, dFdx, dFdy, dot, float, floor, Fn, fract, fwidth, length, max, mix, normalFlat, normalize, normalViewGeometry, normalWorldGeometry, positionView, positionWorld, sign, sin, smoothstep, sqrt, step, texture, vec2, vec3 } from 'three/tsl';
import { villageLight } from './villageLight';
import { RING_MASK, RING_WIDTH, Scatter } from '../gen/scatter';
import { OUTER_CELL, World } from '../gen/terrain';
import { BARE_CM, GRADE_LIMITS, PISTE_SNOW, PISTE_SNOW_AT, Rect, SLOPE_BASE, SNOW_MIN } from '../sim/resort';
import { lakeMap } from './lake';
import { noiseTexture } from './noiseTex';
import { N, U, floodLight } from './shared';
import { beyondShadowMap, forestShadow } from './lighting';
import { tune } from './tune';

export interface TerrainTextures {
  /** RGBA half-float: piste coverage, offset across the run in metres, difficulty class 0..3 */
  piste: THREE.DataTexture;
  /** RGBA8: cleared pad, forest density, slope over the 40 m the runs are graded on (255 = 100%), wind exposure */
  mask: THREE.DataTexture;
  /** R: forest cover of the band of trees outside the playable square */
  ring: THREE.DataTexture;
  /** R32F: exact heights per grid vertex, unfiltered */
  height: THREE.DataTexture;
  /** R8: how much skiing each 16 m cell has seen, 0..1 on a square-root scale */
  traffic: THREE.DataTexture;
  /** RG8: what has become of the snow on the runs: how far skis have chopped it, and how thin it lies (0 good cover .. 0.6 the least a run opens with .. 1 none) */
  cover: THREE.DataTexture;
  /** RGBA8, one point every 16 m: snow depth (square root of its share of 3 m), fresh snow (share of 50 cm), avalanche danger, spare */
  snow: THREE.DataTexture;
  /** R8: ground that is built over (road, car parks, floors of houses), as a ramp: above 0.8 is on it */
  paved: THREE.DataTexture;
}

export interface TerrainView {
  group: THREE.Group;
  /** the playable square, as a grid of chunks that each pick a level of detail */
  inner: THREE.Group;
  /** call every frame so chunks follow the camera's distance */
  update(camera: THREE.Camera): void;
  /** multiplier on the distances at which chunks drop detail */
  lodScale: number;
  outer: THREE.Mesh;
  textures: TerrainTextures;
  /** the complete ground material (the ground is drawn with it or with a lighter one that gives the same picture: see buildMaterial) */
  material: THREE.MeshLambertNodeMaterial;
  /** the ground moved inside this block of cells: refresh the mesh */
  updateHeights(rect: Rect): void;
  /** runs or clearings changed inside this block of cells: refresh the map layers */
  updateLayers(rect: Rect): void;
  /** the snow on the runs inside this block of cells looks different: refresh that layer alone */
  updateCover(rect: Rect): void;
  /** the wind map changed: `at` gives the share of the general wind at a place, about 0.3 .. 1.8 */
  setWind(at: (x: number, z: number) => number): void;
  /** where people ski: seconds of skiing per cell on an `n` by `n` grid, and the busiest cell's value */
  setTraffic(data: Float32Array, n: number, peak: number): void;
  /** the snow map changed: `fill` writes four bytes per point of an `n` by `n` grid */
  setSnow(fill: (out: Uint8Array, n: number) => void): void;
}

const OUTER_HALF = 16000;

export function createTerrain(world: World, scatter: Scatter): TerrainView {
  const layers = buildTextures(world, scatter);
  const textures = layers.textures;
  // Eight materials that give the same picture wherever each is used: with or without the detail
  // that is only there close to, the planning views, and the lights of the night. See buildMaterial.
  const kinds = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => buildMaterial(world, textures, { detail: (k & 1) === 0, views: (k & 2) !== 0, glow: (k & 4) !== 0 }));
  const kind = (far: boolean, views: boolean, glow: boolean) => kinds[(far ? 1 : 0) + (views ? 2 : 0) + (glow ? 4 : 0)];
  const material = kinds[6];

  const inner = buildInner(world, material);

  const outer = new THREE.Mesh(buildOuterGeometry(world), material);
  outer.receiveShadow = true;
  outer.castShadow = false;
  outer.frustumCulled = false;
  let outerFar = false;

  const group = new THREE.Group();
  group.add(inner.group, outer);
  // each of them is drawn from the first frame on (a triangle of no size), so that none is
  // first put together in the middle of the game, when the eye moves or a map view comes up
  for (const m of kinds) group.add(inner.primer(m));
  const view: TerrainView = {
    group,
    inner: inner.group,
    outer,
    textures,
    material,
    lodScale: 1,
    update: (camera) => {
      const views = !tune.leanGround || U.slopeMap.value > 0 || U.windMap.value > 0 || U.trafficMap.value > 0 || U.contours.value > 0 || U.viewMap.value > 0 || U.dangerMap.value > 0 || U.snowMap.value > 0;
      const glow = !tune.dayGround || U.lamps.value > 0 || U.flood.value > 0 || U.cats.some((c: N) => c.value.z !== 0 || c.value.w !== 0);
      const farOn = tune.farGround;
      inner.update(camera, view.lodScale, (far) => kind(far && farOn, views, glow));
      // the ring of far country: without the close-up detail unless the eye stands at the edge of the land
      const p = camera.position;
      const inset = world.size / 2 - Math.max(Math.abs(p.x), Math.abs(p.z));
      outerFar = inset > DETAIL_REACH + OUTER_CELL + (outerFar ? 0 : 15);
      const want = kind(outerFar && farOn, views, glow);
      if (outer.material !== want) outer.material = want;
    },
    updateHeights: (rect) => {
      inner.updateHeights(rect);
      textures.height.needsUpdate = true;
      // the slope is measured over 40 m, so cells a little outside the block change too
      const n = world.grid;
      layers.update({ i0: Math.max(0, rect.i0 - 3), j0: Math.max(0, rect.j0 - 3), i1: Math.min(n - 1, rect.i1 + 3), j1: Math.min(n - 1, rect.j1 + 3) });
    },
    updateLayers: (rect) => layers.update(rect),
    updateCover: (rect) => layers.updateCover(rect),
    setWind: (at) => layers.setWind(at),
    setTraffic(data, n, peak) {
      const t = textures.traffic;
      if (t.image.width !== n) return;
      const out = t.image.data as Uint8Array;
      const k = 1 / Math.max(1, peak);
      for (let i = 0; i < out.length; i++) out[i] = Math.min(255, Math.round(Math.sqrt(data[i] * k) * 255));
      t.needsUpdate = true;
    },
    setSnow(fill) {
      const t = textures.snow;
      fill(t.image.data as Uint8Array, t.image.width);
      t.needsUpdate = true;
    },

  };
  return view;
}

function buildTextures(world: World, scatter: Scatter): { textures: TerrainTextures; update(rect: Rect): void; updateCover(rect: Rect): void; setWind(at: (x: number, z: number) => number): void } {
  const forestDensity = scatter.forestDensity;
  const n = world.grid;
  const cells = n * n;
  const pd = new Uint16Array(cells * 4);
  const md = new Uint8Array(cells * 4);
  const cd = new Uint8Array(cells * 4);
  const vd = new Uint8Array(cells);
  const writeCover = (rect: Rect) => {
    for (let j = rect.j0; j <= rect.j1; j++) {
      for (let i = rect.i0; i <= rect.i1; i++) {
        const k = j * n + i;
        cd[k * 4] = world.pisteWear[k];
        // (from the middle up how thin the snow is, from the middle down how much of it is new: the two never go together)
        cd[k * 4 + 1] = world.pisteThin[k] > 25 ? 128 + (world.pisteThin[k] >> 1) : 128 - (world.pisteSoft[k] >> 1);
        // the snow on the run here, and whether there is a figure at all: kept so that the blend
        // between a cell with a figure and one without gives the figure, not half of it
        const deep = world.pisteDeep[k];
        cd[k * 4 + 2] = deep === 255 ? 0 : deep;
        cd[k * 4 + 3] = deep === 255 ? 0 : 255;
      }
    }
  };
  const one = THREE.DataUtils.toHalfFloat(1);
  const half = world.size / 2;
  const cellSize = world.cell;
  const reach = SLOPE_BASE / 2;
  const write = (rect: Rect) => {
    for (let j = rect.j0; j <= rect.j1; j++) {
      for (let i = rect.i0; i <= rect.i1; i++) {
        const k = j * n + i;
        pd[k * 4] = THREE.DataUtils.toHalfFloat(world.pisteCover[k]);
        pd[k * 4 + 1] = THREE.DataUtils.toHalfFloat(world.pisteLat[k]);
        pd[k * 4 + 2] = THREE.DataUtils.toHalfFloat(world.pisteClass[k]);
        pd[k * 4 + 3] = THREE.DataUtils.toHalfFloat(world.pisteSnow[k]);
        md[k * 4] = Math.round(world.padCover[k] * 255);
        vd[k] = Math.round(world.paved[k] * 255);
        // the forest floor is only dark where the trees still stand
        // (the cover is not reckoned on the square's outermost line of points: there the mask repeats the
        // line next to it, or the forest floor would fade out along the border in a pale strip)
        const kf = Math.min(n - 2, Math.max(1, j)) * n + Math.min(n - 2, Math.max(1, i));
        md[k * 4 + 1] = world.cleared[k] ? 0 : Math.round(forestDensity[kf] * 255);
        // how steep the ground is, over the same 40 m the runs are graded on
        const x = i * cellSize - half;
        const z = j * cellSize - half;
        const gx = (world.heightAt(x + reach, z) - world.heightAt(x - reach, z)) / SLOPE_BASE;
        const gz = (world.heightAt(x, z + reach) - world.heightAt(x, z - reach)) / SLOPE_BASE;
        md[k * 4 + 2] = Math.min(255, Math.round(Math.hypot(gx, gz) * 255));
      }
    }
  };
  write({ i0: 0, j0: 0, i1: n - 1, j1: n - 1 });
  const piste = new THREE.DataTexture(pd, n, n, THREE.RGBAFormat, THREE.HalfFloatType);
  piste.minFilter = piste.magFilter = THREE.LinearFilter;
  piste.wrapS = piste.wrapT = THREE.ClampToEdgeWrapping;
  piste.colorSpace = THREE.NoColorSpace;
  piste.needsUpdate = true;

  writeCover({ i0: 0, j0: 0, i1: n - 1, j1: n - 1 });
  const cover = new THREE.DataTexture(cd, n, n, THREE.RGBAFormat, THREE.UnsignedByteType);
  cover.minFilter = cover.magFilter = THREE.LinearFilter;
  cover.wrapS = cover.wrapT = THREE.ClampToEdgeWrapping;
  cover.colorSpace = THREE.NoColorSpace;
  cover.generateMipmaps = false;
  cover.needsUpdate = true;

  const mask = new THREE.DataTexture(md, n, n, THREE.RGBAFormat, THREE.UnsignedByteType);
  mask.minFilter = mask.magFilter = THREE.LinearFilter;
  mask.wrapS = mask.wrapT = THREE.ClampToEdgeWrapping;
  mask.colorSpace = THREE.NoColorSpace;
  mask.needsUpdate = true;

  const height = new THREE.DataTexture(world.heights, n, n, THREE.RedFormat, THREE.FloatType);
  height.minFilter = height.magFilter = THREE.NearestFilter;
  height.wrapS = height.wrapT = THREE.ClampToEdgeWrapping;
  height.colorSpace = THREE.NoColorSpace;
  height.generateMipmaps = false;
  height.needsUpdate = true;

  const rd = new Uint8Array(RING_MASK * RING_MASK);
  for (let k = 0; k < rd.length; k++) rd[k] = Math.round(scatter.ringDensity[k] * 255);
  const ring = new THREE.DataTexture(rd, RING_MASK, RING_MASK, THREE.RedFormat, THREE.UnsignedByteType);
  ring.minFilter = ring.magFilter = THREE.LinearFilter;
  ring.wrapS = ring.wrapT = THREE.ClampToEdgeWrapping;
  ring.colorSpace = THREE.NoColorSpace;
  ring.needsUpdate = true;
  const tn = Math.ceil(world.size / 16);
  const traffic = new THREE.DataTexture(new Uint8Array(tn * tn), tn, tn, THREE.RedFormat, THREE.UnsignedByteType);
  traffic.minFilter = traffic.magFilter = THREE.LinearFilter;
  traffic.wrapS = traffic.wrapT = THREE.ClampToEdgeWrapping;
  traffic.colorSpace = THREE.NoColorSpace;
  traffic.needsUpdate = true;
  const sn = Math.round(world.size / 16) + 1;
  const paved = new THREE.DataTexture(vd, n, n, THREE.RedFormat, THREE.UnsignedByteType);
  paved.minFilter = paved.magFilter = THREE.LinearFilter;
  paved.wrapS = paved.wrapT = THREE.ClampToEdgeWrapping;
  paved.colorSpace = THREE.NoColorSpace;
  paved.generateMipmaps = false;
  paved.needsUpdate = true;
  const snow = new THREE.DataTexture(new Uint8Array(sn * sn * 4), sn, sn, THREE.RGBAFormat, THREE.UnsignedByteType);
  snow.minFilter = snow.magFilter = THREE.LinearFilter;
  snow.wrapS = snow.wrapT = THREE.ClampToEdgeWrapping;
  snow.colorSpace = THREE.NoColorSpace;
  snow.needsUpdate = true;
  return {
    textures: { piste, mask, ring, height, traffic, snow, cover, paved },
    update(rect) {
      write(rect);
      piste.needsUpdate = true;
      mask.needsUpdate = true;
      paved.needsUpdate = true;
    },
    updateCover(rect) {
      writeCover(rect);
      cover.needsUpdate = true;
    },
    setWind(at) {
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) md[(j * n + i) * 4 + 3] = Math.max(0, Math.min(255, Math.round(((at(i * cellSize - half, j * cellSize - half) - 0.3) / 1.5) * 255)));
      }
      mask.needsUpdate = true;
    },
  };
}

/** Cells per side of one terrain chunk. Must divide the grid and be a multiple of the coarsest stride. */
const TERRAIN_CHUNK = 60;
const TERRAIN_STRIDES = [1, 2, 4];
/** Chunks hang a curtain this far below their edges so neighbours at different detail never show a gap. */
const SKIRT_DROP = 28;

/**
 * Beyond this distance from the eye none of the close-up detail of the ground is left: the moguls
 * fade out last, at 300 m. Ground all of which lies further off is drawn with a material that
 * does not work that detail out. (Every fade of close-up detail in buildMaterial must end within it.)
 */
const DETAIL_REACH = 300;

interface InnerTerrain {
  group: THREE.Group;
  /** `kind` gives the material for a chunk: `far` when all of it lies beyond the reach of the close-up detail */
  update(camera: THREE.Camera, scale: number, kind: (far: boolean) => THREE.Material): void;
  updateHeights(rect: Rect): void;
  /** a triangle of no size that is always drawn with this material */
  primer(material: THREE.Material): THREE.Mesh;
}

/**
 * The playable square. All chunks share one vertex buffer at full resolution; each has three
 * index buffers that use every vertex, every second or every fourth, chosen by distance.
 */
function buildInner(world: World, material: THREE.Material): InnerTerrain {
  const n = world.grid;
  const cell = world.cell;
  const half = world.size / 2;
  const h = world.heights;
  const C = TERRAIN_CHUNK;

  // vertices on chunk borders get a lowered twin for the skirts
  const twin = new Int32Array(n * n).fill(-1);
  let total = n * n;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (i % C === 0 || j % C === 0) twin[j * n + i] = total++;

  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  /** Write the position and normal of one grid vertex (and its skirt twin) from the height map. */
  const setVertex = (i: number, j: number) => {
    const k = j * n + i;
    pos[k * 3] = i * cell - half;
    pos[k * 3 + 1] = h[k];
    pos[k * 3 + 2] = j * cell - half;
    const il = i > 0 ? i - 1 : i;
    const ir = i < n - 1 ? i + 1 : i;
    const ju = j > 0 ? j - 1 : j;
    const jd = j < n - 1 ? j + 1 : j;
    const gx = (h[j * n + ir] - h[j * n + il]) / ((ir - il) * cell);
    const gz = (h[jd * n + i] - h[ju * n + i]) / ((jd - ju) * cell);
    const l = 1 / Math.hypot(gx, 1, gz);
    nor[k * 3] = -gx * l;
    nor[k * 3 + 1] = l;
    nor[k * 3 + 2] = -gz * l;
    const t = twin[k];
    if (t >= 0) {
      pos[t * 3] = pos[k * 3];
      pos[t * 3 + 1] = h[k] - SKIRT_DROP;
      pos[t * 3 + 2] = pos[k * 3 + 2];
      nor[t * 3] = nor[k * 3];
      nor[t * 3 + 1] = nor[k * 3 + 1];
      nor[t * 3 + 2] = nor[k * 3 + 2];
    }
  };
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) setVertex(i, j);
  const posAttr = new THREE.BufferAttribute(pos, 3);
  const norAttr = new THREE.BufferAttribute(nor, 3);

  interface Chunk {
    mesh: THREE.Mesh;
    geos: THREE.BufferGeometry[];
    centre: THREE.Vector3;
    radius: number;
    lod: number;
    /** all of it lies beyond the reach of the close-up detail */
    far: boolean;
  }
  /** Centre and radius of the sphere around one chunk, from the current heights. */
  const bounds = (ci: number, cj: number, centre: THREE.Vector3): number => {
    let lo = Infinity;
    let hi = -Infinity;
    for (let j = cj * C; j <= (cj + 1) * C; j++) {
      for (let i = ci * C; i <= (ci + 1) * C; i++) {
        const v = h[j * n + i];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
    centre.set((ci + 0.5) * C * cell - half, (lo + hi) / 2, (cj + 0.5) * C * cell - half);
    return Math.hypot(C * cell * 0.7072, (hi - lo) / 2 + SKIRT_DROP);
  };
  const chunks: Chunk[] = [];
  const group = new THREE.Group();
  const side = (n - 1) / C;

  for (let cj = 0; cj < side; cj++) {
    for (let ci = 0; ci < side; ci++) {
      const centre = new THREE.Vector3();
      const radius = bounds(ci, cj, centre);

      const geos = TERRAIN_STRIDES.map((st) => {
        const m = C / st;
        const idx = new Uint32Array(m * m * 6 + m * 4 * 12);
        let q = 0;
        for (let b = 0; b < m; b++) {
          for (let a = 0; a < m; a++) {
            const i0 = ci * C + a * st;
            const j0 = cj * C + b * st;
            const A = j0 * n + i0;
            const B = A + st;
            const D0 = A + st * n;
            const D = D0 + st;
            // alternate the diagonal so facets have no directional grain
            if ((i0 / st + j0 / st) & 1) {
              idx[q++] = A; idx[q++] = D0; idx[q++] = B;
              idx[q++] = B; idx[q++] = D0; idx[q++] = D;
            } else {
              idx[q++] = A; idx[q++] = D0; idx[q++] = D;
              idx[q++] = A; idx[q++] = D; idx[q++] = B;
            }
          }
        }
        // skirts along the four edges, both windings so they show from either side
        const wall = (p0: number, p1: number) => {
          const t0 = twin[p0];
          const t1 = twin[p1];
          idx[q++] = p0; idx[q++] = p1; idx[q++] = t1;
          idx[q++] = p0; idx[q++] = t1; idx[q++] = t0;
          idx[q++] = p1; idx[q++] = p0; idx[q++] = t1;
          idx[q++] = t1; idx[q++] = p0; idx[q++] = t0;
        };
        for (let a = 0; a < m; a++) {
          const i0 = ci * C + a * st;
          const j0 = cj * C + a * st;
          wall(cj * C * n + i0, cj * C * n + i0 + st);
          wall((cj + 1) * C * n + i0, (cj + 1) * C * n + i0 + st);
          wall(j0 * n + ci * C, (j0 + st) * n + ci * C);
          wall(j0 * n + (ci + 1) * C, (j0 + st) * n + (ci + 1) * C);
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', posAttr);
        geo.setAttribute('normal', norAttr);
        geo.setIndex(new THREE.BufferAttribute(idx, 1));
        geo.boundingSphere = new THREE.Sphere(centre.clone(), radius);
        return geo;
      });

      const mesh = new THREE.Mesh(geos[2], material);
      mesh.receiveShadow = true;
      mesh.castShadow = false;
      group.add(mesh);
      chunks.push({ mesh, geos, centre, radius, lod: 2, far: false });
    }
  }

  return {
    group,
    primer(mat) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', posAttr);
      geo.setAttribute('normal', norAttr);
      geo.setIndex(new THREE.BufferAttribute(new Uint32Array(3), 1));
      const mesh = new THREE.Mesh(geo, mat);
      mesh.receiveShadow = true;
      mesh.castShadow = false;
      mesh.frustumCulled = false;
      return mesh;
    },
    updateHeights(rect) {
      // one cell wider than the change, because each normal reads its neighbours
      const i0 = Math.max(0, rect.i0 - 1);
      const i1 = Math.min(n - 1, rect.i1 + 1);
      const j0 = Math.max(0, rect.j0 - 1);
      const j1 = Math.min(n - 1, rect.j1 + 1);
      let t0 = Infinity;
      let t1 = -1;
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          setVertex(i, j);
          const t = twin[j * n + i];
          if (t >= 0) {
            if (t < t0) t0 = t;
            if (t > t1) t1 = t;
          }
        }
      }
      // send only the rows that changed, not the whole mountain
      for (const attr of [posAttr, norAttr]) {
        attr.addUpdateRange((j0 * n + i0) * 3, ((j1 - j0) * n + (i1 - i0) + 1) * 3);
        if (t1 >= 0) attr.addUpdateRange(t0 * 3, (t1 - t0 + 1) * 3);
        attr.needsUpdate = true;
      }
      for (let cj = Math.max(0, Math.floor((j0 - 1) / C)); cj <= Math.min(side - 1, Math.floor(j1 / C)); cj++) {
        for (let ci = Math.max(0, Math.floor((i0 - 1) / C)); ci <= Math.min(side - 1, Math.floor(i1 / C)); ci++) {
          const c = chunks[cj * side + ci];
          c.radius = bounds(ci, cj, c.centre);
          for (const g of c.geos) g.boundingSphere!.set(c.centre, c.radius);
        }
      }
    },
    update(camera, scale, kind) {
      const near = 900 * scale;
      const far = 2600 * scale;
      for (const c of chunks) {
        // (nothing of the chunk is nearer than this)
        const d = camera.position.distanceTo(c.centre) - c.radius;
        // hysteresis so a chunk on the boundary does not flip back and forth
        const lod = d < (c.lod === 0 ? near * 1.12 : near) ? 0 : d < (c.lod <= 1 ? far * 1.1 : far) ? 1 : 2;
        if (lod !== c.lod) {
          c.lod = lod;
          c.mesh.geometry = c.geos[lod];
        }
        c.far = d > (c.far ? DETAIL_REACH : DETAIL_REACH + 15);
        const want = kind(c.far);
        if (c.mesh.material !== want) c.mesh.material = want;
      }
    },
  };
}

/** Coarse terrain ring around the playable square, out to the haze. */
function buildOuterGeometry(world: World): THREE.BufferGeometry {
  const g = Math.round((OUTER_HALF * 2) / OUTER_CELL) + 1;
  const half = world.size / 2;
  const pos = new Float32Array(g * g * 3);
  for (let j = 0; j < g; j++) {
    for (let i = 0; i < g; i++) {
      const x = i * OUTER_CELL - OUTER_HALF;
      const z = j * OUTER_CELL - OUTER_HALF;
      const k = (j * g + i) * 3;
      pos[k] = x;
      pos[k + 1] = world.regional(x, z);
      pos[k + 2] = z;
    }
  }
  const eps = 0.01;
  const isIn = (i: number, j: number) => Math.abs(i * OUTER_CELL - OUTER_HALF) <= half + eps && Math.abs(j * OUTER_CELL - OUTER_HALF) <= half + eps;
  const idx: number[] = [];
  for (let j = 0; j < g - 1; j++) {
    for (let i = 0; i < g - 1; i++) {
      if (isIn(i, j) && isIn(i + 1, j) && isIn(i, j + 1) && isIn(i + 1, j + 1)) continue;
      const a = j * g + i;
      const b = a + 1;
      const c = a + g;
      const d = c + 1;
      if ((i + j) & 1) idx.push(a, c, b, b, c, d);
      else idx.push(a, c, d, a, d, b);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/**
 * The ground. Built eight times over, each for ground it gives the very same picture on as the
 * complete one, at less work a pixel:
 * - `detail` off leaves out what is only there close to (corduroy, moguls, glints, the relief of
 *   the snow). Each of those is faded to nothing by its distance from the eye, the last at
 *   DETAIL_REACH: beyond it the complete material works them out and multiplies them by nought.
 * - `views` off leaves out the planning views (slope, wind, traffic, snow, views, avalanches,
 *   contours). Each is multiplied by its switch, which is nought while no such view is up.
 * - `glow` off leaves out the lights of the night on the ground (the lamps of the village, the
 *   snowcats' headlights, the floodlights): each is nought by day.
 * The tint of the runs, the edge of the land and the brush stay in all of them.
 */
function buildMaterial(world: World, tex: TerrainTextures, kind: { detail: boolean; views: boolean; glow: boolean }): THREE.MeshLambertNodeMaterial {
  const { detail, views, glow } = kind;
  // plain diffuse: snow, grass and rock have no highlight worth paying for on every pixel
  const mat = new THREE.MeshLambertNodeMaterial();
  const size = world.size;

  const P: N = positionWorld;
  const Ng: N = normalWorldGeometry;
  const uvw: N = P.xz.div(size).add(0.5);
  const insideX = step(0.0, uvw.x).mul(step(uvw.x, 1.0));
  const insideZ = step(0.0, uvw.y).mul(step(uvw.y, 1.0));
  const inside: N = insideX.mul(insideZ);

  const nLow: N = texture(noiseTexture, P.xz.div(1900));
  const nMid: N = texture(noiseTexture, P.xz.div(230));
  const nFine: N = texture(noiseTexture, P.xz.div(21));
  const pisteS: N = texture(tex.piste, uvw);
  const maskS: N = texture(tex.mask, uvw);
  const coverS: N = texture(tex.cover, uvw);

  const cover: N = pisteS.r.mul(inside);
  // what skis and thaw have made of the snow on the runs
  const wear: N = coverS.r.mul(cover);
  const thinSoft: N = coverS.g.mul(255).sub(128).div(127);
  const thin: N = thinSoft.max(0).mul(cover);
  // what is left of the snowcats' work: new snow lies over it
  const rolled: N = cover.mul(float(1).sub(thinSoft.negate().clamp(0, 1)));
  const camDist: N = length(P.sub(cameraPosition));
  // first the corduroy is cut up by tracks and pushed-up heaps, then bumps grow out of it
  const cut: N = smoothstep(0.08, 0.5, wear);
  const chop: N = smoothstep(0.3, 0.9, wear);
  const mogulNear: N = float(1).sub(smoothstep(110, 300, camDist));
  // moguls: rounded bumps about four metres apart in rows set at a slant, never quite regular
  const mogulAt: N = P.xz.add(texture(noiseTexture, P.xz.mul(0.017)).rg.sub(0.5).mul(4.2));
  const mogul: N = sin(mogulAt.x.mul(1.6).add(mogulAt.y.mul(0.53))).mul(sin(mogulAt.y.mul(1.6).sub(mogulAt.x.mul(0.53)))).mul(0.5).add(0.5);
  const pad: N = maskS.r.mul(inside);
  // forest floor: inside from the detailed mask, in the surrounding band from the coarse one
  const reach = size / 2 + RING_WIDTH;
  const ringS: N = texture(tex.ring, P.xz.add(reach).div(reach * 2)).r.mul(float(1).sub(inside));
  const forestIn: N = maskS.g.mul(inside).add(ringS);
  // 0 inside and through the band of real trees, rising to 1 where only the painted forest remains
  const beyond: N = smoothstep(RING_WIDTH * 0.5, RING_WIDTH, max(abs(P.x), abs(P.z)).sub(size / 2));

  const slope: N = float(1).sub(Ng.y);
  const steep: N = slope.add(nMid.g.sub(0.5).mul(0.1)).add(nFine.b.sub(0.5).mul(0.05));
  const rock: N = smoothstep(0.25, 0.37, steep).mul(float(1).sub(cover)).mul(float(1).sub(pad));

  // Where snow lies: everywhere in winter, only high and on shaded faces in summer.
  const northness: N = Ng.z.negate();
  // (on the mountain that is played the line follows what the snow is counted by: altitude and
  // which way the slope faces, with a ragged edge; only the far ranges get the long swells)
  const snowAlt: N = P.y.add(northness.mul(170)).add(nLow.r.sub(0.5).mul(300).mul(beyond)).add(nMid.g.sub(0.5).mul(70));
  // the snow line comes from the weather: far below the valley in a good winter, creeping up the
  // mountain in a thaw, and above the summits by high summer
  const snowline: N = U.snowLine;
  const snowBase: N = smoothstep(snowline.sub(30), snowline.add(60), snowAlt);
  const snowHold: N = float(1).sub(smoothstep(0.2, 0.36, steep.add(nFine.g.sub(0.5).mul(0.08))));
  // runs with machine snow stay white below the snow line: ribbons across brown meadows
  const offPiste: N = max(snowBase.mul(mix(snowHold, float(1), cover)), pisteS.a.mul(inside));
  // On a run the snow that is drawn is the snow that is counted: white all over from the depth a
  // run opens with, so that nobody is seen skiing on grass; below that the ground wears through
  // in patches that grow and join; and under a couple of centimetres it lies bare.
  const patchy: N = nMid.b.mul(0.5).add(nFine.r.mul(0.5));
  const pisteKnown: N = smoothstep(0.3, 0.7, coverS.a).mul(smoothstep(0.35, 0.6, pisteS.r)).mul(inside);
  const pisteDepth: N = coverS.b.div(max(coverS.a, 0.004)).mul(510);
  const lies: N = clamp(pisteDepth.sub(BARE_CM).div(SNOW_MIN - BARE_CM), 0, 1);
  // (the patches are spread over the whole of that band: the noise they are cut from lies mostly between a quarter and three quarters)
  const patchAt: N = float(0.8).sub(lies.mul(0.62));
  const pisteWhite: N = max(smoothstep(patchAt.sub(0.05), patchAt.add(0.05), patchy).mul(smoothstep(0.0, 0.1, lies)), smoothstep(0.9, 1.0, lies));
  const snow: N = mix(offPiste, pisteWhite, pisteKnown);

  // The colours of the ground go by altitude: meadow below, the pale grass of the heights toward the
  // forest's upper edge, scree above it. A generated mountain has these at fixed heights; a real
  // place has them about its own treeline, which may stand at 1,000 m or at 3,500.
  const TL = world.shape === 'real' ? world.treeline : 1930;
  // Procedural forest tint for the far terrain, which has no tree models.
  const treeline: N = float(TL).add(nLow.g.sub(0.5).mul(240));
  const forestOut: N = float(1)
    .sub(smoothstep(treeline.sub(170), treeline, P.y))
    .mul(float(1).sub(smoothstep(0.16, 0.27, slope)))
    .mul(smoothstep(0.34, 0.52, nLow.r.mul(0.75).add(nMid.g.mul(0.25))))
    .mul(beyond);

  // the village's lanes: trodden, with a ragged edge; none where a run lies over them or something is built
  const village = villageLight(world);
  const villageS: N = texture(village.tex, P.xz.sub(vec2(village.x0, village.z0)).div(village.span));
  const laneRaw: N = villageS.g.mul(inside).mul(float(1).sub(cover));
  const lane: N = smoothstep(0.34, 0.62, laneRaw.add(nFine.g.sub(0.5).mul(0.42)));

  mat.colorNode = Fn(() => {
    // summer ground
    // meadow: broad drifts of yellow-green over deeper green, with fine mottling
    const meadow = mix(mix(color('#4f8a30'), color('#8fc047'), nMid.g), mix(color('#6a9a35'), color('#b9d255'), nFine.g), nLow.b.mul(0.55).add(0.1));
    const alpine = mix(color('#86924c'), color('#b3ab63'), nMid.g);
    const altT = smoothstep(TL - 450, TL + 30, P.y.add(nLow.r.sub(0.5).mul(260)));
    const scree = mix(color('#8d8780'), color('#a39b90'), nFine.b);
    const screeT = smoothstep(TL + 30, TL + 330, P.y.add(nMid.r.sub(0.5).mul(220)));
    const ground: N = mix(mix(meadow, alpine, altT), scree, screeT).toVar();
    // out of season the grass is dead and straw-coloured where the snow has gone
    ground.assign(mix(ground, mix(color('#84754c'), color('#a3935f'), nMid.g), float(1).sub(U.season).mul(0.86)));
    ground.assign(mix(ground, color('#3f5f2d'), forestIn.mul(0.75)));
    // a run without snow: mown meadow in summer, flattened straw and mud out of season
    const bareRun = mix(mix(color('#8f8458'), color('#7d7149'), nFine.b), mix(color('#a8cf5e'), color('#8fbf4b'), nFine.b), U.season);
    ground.assign(mix(ground, bareRun, cover.mul(0.55)));
    // village ground: worn paths through the grass
    ground.assign(mix(ground, mix(color('#b3a27f'), color('#9a8d6c'), nFine.b), pad.mul(smoothstep(0.42, 0.6, nMid.b.add(nFine.g.mul(0.3)))).mul(0.8).mul(0.45)));
    // its lanes: gravel (the square is paved, see villageYard.ts)
    ground.assign(mix(ground, mix(color('#c9b893'), color('#ad9b77'), nFine.b), lane.mul(0.92)));
    // the lake's shore: a strip of pebbles at the water's edge, darker where it is wet, and the bed under the water
    const lake = lakeMap(world);
    const byLake = smoothstep(0.05, 0.55, texture(lake.tex, P.xz.sub(vec2(lake.x0, lake.z0)).div(vec2(lake.sx, lake.sz))).g);
    const strand = float(1).sub(smoothstep(world.lake.level + 0.1, world.lake.level + 0.8, P.y.add(nFine.r.sub(0.5).mul(0.35)))).mul(byLake);
    const wetLine = float(1).sub(smoothstep(world.lake.level - 0.05, world.lake.level + 0.22, P.y));
    ground.assign(mix(ground, mix(color('#aaa084'), color('#8a8470'), nFine.b).mul(mix(float(1), float(0.72), wetLine)), strand.mul(0.9)));

    // rock with faint strata
    const band = smoothstep(0.35, 0.65, fract(P.y.mul(0.012).add(nLow.g.mul(2.2))));
    const rockCol: N = mix(mix(color(world.rockTones[0]), color(world.rockTones[1]), nMid.r), color(world.rockTones[2]), band.mul(0.35));
    const base: N = mix(ground, rockCol, rock).toVar();

    // snow: clean on groomed runs, faintly blue in hollows, grey where trodden
    const snowCol: N = mix(color('#e9f0f9'), color('#f7fafd'), nMid.b).toVar();
    snowCol.assign(mix(snowCol, color('#fbfdff'), cover.mul(0.8)));
    snowCol.assign(mix(snowCol, color('#e6ebf3'), pad.mul(0.5)));
    // the lanes: pressed grey by boots and sledges, with grit strewn in the middle, and a brighter edge where it is shovelled aside
    const grit = mix(color('#cdd3da'), color('#b3ada1'), smoothstep(0.4, 0.75, nFine.b).mul(0.6));
    snowCol.assign(mix(snowCol, grit, lane.mul(0.86)));
    // under the trees the snow sits in shade: fakes forest shadow where the shadow map is too coarse
    snowCol.assign(mix(snowCol, color('#7f93b4'), forestIn.mul(0.82)));
    // corduroy: the groomer's fine ridges along each run, only resolvable up close
    if (detail) {
      const near = float(1).sub(smoothstep(40, 130, length(P.sub(cameraPosition))));
      const ridge = smoothstep(-0.3, 0.3, sin(pisteS.g.mul(15.7)));
      snowCol.mulAssign(float(1).sub(rolled.mul(near).mul(ridge).mul(0.085).mul(float(1).sub(cut))));
    }
    // a worn run is duller from afar and, close to, grey-blue in the troughs between its bumps
    snowCol.mulAssign(float(1).sub(wear.mul(0.03)));
    if (detail) snowCol.assign(mix(snowCol, snowCol.mul(vec3(0.8, 0.86, 0.96)), smoothstep(0.75, 0.2, mogul).mul(chop).mul(mogulNear).mul(0.8)));
    // thin snow is dirty snow: scraped, and greyer than what lies deep (but no grass shows through what is skied)
    snowCol.assign(mix(snowCol, color('#cfc9b8'), thin.mul(0.42)));
    base.assign(mix(base, snowCol, snow));

    // far forest: dark conifer green, frosted in winter
    const farForest = mix(color('#243d31'), color('#2f5a2c'), U.season);
    const frosted = mix(farForest, color('#8fa3ab'), snowBase.mul(0.3));
    base.assign(mix(base, frosted, forestOut.mul(0.9)));

    let lit: N = base;
    if (detail) {
      // snow sparkle: tiny glints that come and go as the view shifts. Brightening the snow itself,
      // rather than adding light, means they only fire where the sun actually reaches.
      const view: N = normalize(P.sub(cameraPosition));
      const g1 = texture(noiseTexture, P.xz.mul(0.43).add(view.xz.mul(0.9))).a;
      const g2 = texture(noiseTexture, P.xz.mul(1.37).add(view.xz.mul(1.7))).a;
      const fade = float(1).sub(smoothstep(25, 160, length(P.sub(cameraPosition))));
      const glint = smoothstep(0.972, 1.0, g1).add(smoothstep(0.985, 1.0, g2)).mul(fade).mul(snow);
      // hollows between the ripples read slightly darker and bluer even where no sun reaches
      const hollow = float(0.056).sub(snowRelief).mul(6.5).clamp(0, 1).mul(reliefNear).mul(snow).mul(float(1).sub(rolled));
      base.assign(mix(base, base.mul(vec3(0.9, 0.94, 1.0)), hollow.mul(0.55)));
      lit = base.mul(glint.mul(1.1).add(1)).toVar();
    }

    // Planning views, drawn on the map itself. Slope map: the whole mountain coloured by how
    // steep the ground is, in piste colours. Run map: each run tinted by its difficulty.
    const classColour = (c: N): N =>
      mix(mix(mix(color('#3fb45f'), color('#2f7fe0'), step(0.5, c)), color('#e2483d'), step(1.5, c)), color('#23272d'), step(2.5, c));
    if (views) {
      // (the slope comes from the map layer measured over 40 m, the same baseline the runs are graded on)
      const tanSlope: N = maskS.b;
      const slopeClass: N = step(GRADE_LIMITS[0], tanSlope).add(step(GRADE_LIMITS[1], tanSlope)).add(step(GRADE_LIMITS[2], tanSlope));
      lit.assign(mix(lit, classColour(slopeClass).mul(0.9), U.slopeMap.mul(0.62).mul(inside)));
      // Wind map: sheltered ground cool, exposed ground hot, with streaks drifting downwind.
      const wind01: N = maskS.a;
      const windCol: N = mix(mix(color('#1f8a84'), color('#e9dc9a'), smoothstep(0.08, 0.4, wind01)), color('#cf3560'), smoothstep(0.4, 0.75, wind01));
      lit.assign(mix(lit, windCol.mul(0.92), U.windMap.mul(0.7).mul(inside)));
      const wAlong: N = dot(P.xz, U.windDir);
      const wAcross: N = dot(P.xz, vec2(U.windDir.y.negate(), U.windDir.x));
      const streak: N = smoothstep(0.6, 0.78, texture(noiseTexture, vec2(wAlong.mul(0.0031).sub(U.windPhase.mul(0.035)), wAcross.mul(0.019))).r);
      lit.addAssign(vec3(0.5).mul(streak).mul(wind01.mul(0.9).add(0.15)).mul(U.windMap).mul(inside));
      // Traffic map: the mountain dims and the snow that gets skied glows, hotter where more people pass.
      const busy: N = texture(tex.traffic, uvw).r;
      const heat: N = mix(mix(mix(color('#2b6f9c'), color('#f2c14e'), smoothstep(0.12, 0.45, busy)), color('#ea4a2d'), smoothstep(0.45, 0.78, busy)), color('#fff1dc'), smoothstep(0.82, 1.0, busy));
      const dimmed: N = mix(lit, vec3(dot(lit, vec3(0.3, 0.5, 0.2))).mul(0.5), U.trafficMap.mul(0.85).mul(inside));
      lit.assign(mix(dimmed, heat, smoothstep(0.03, 0.16, busy).mul(0.9).mul(U.trafficMap).mul(inside)));
      // Snow map: how deep the snow lies, from bare ground through thin cover to metres of it.
      // (the grid has a point on each edge of the square, so its texels sit half a step inside)
      const sn = Math.round(size / 16) + 1;
      const snowS: N = texture(tex.snow, uvw.mul((sn - 1) / sn).add(0.5 / sn));
      // machine snow on a run counts as good cover whatever lies beside it
      const deep: N = max(snowS.r, pisteS.a.mul(0.39));
      const depthCol: N = mix(
        mix(
          mix(mix(mix(mix(mix(color('#7a5a3a'), color('#e08a2e'), smoothstep(0.02, 0.1, deep)), color('#f2d86a'), smoothstep(0.15, 0.2, deep)), color('#f4efc4'), smoothstep(0.22, 0.3, deep)), color('#c9ecf7'), smoothstep(0.3, 0.39, deep)), color('#7cc4f2'), smoothstep(0.39, 0.52, deep)),
          color('#3f86e0'),
          smoothstep(0.52, 0.66, deep),
        ),
        mix(color('#3a4fc4'), color('#5b2f99'), smoothstep(0.82, 1.0, deep)),
        smoothstep(0.66, 0.82, deep),
      );
      // the pistes in a scale of their own, by the snow that lies on each stretch now (machine snow
      // included): pink where it is too thin, white at what skis well, green the deeper it lies
      const known: N = smoothstep(0.3, 0.7, coverS.a);
      const pisteCm: N = coverS.b.div(max(coverS.a, 0.004)).mul(510);
      const pisteT: N = sqrt(clamp(pisteCm.div(150), 0, 1));
      let pisteCol: N = color(PISTE_SNOW[0][1]);
      for (let q = 1; q < PISTE_SNOW.length; q++) {
        const from = PISTE_SNOW_AT(PISTE_SNOW[q - 1][0]);
        const to = PISTE_SNOW_AT(PISTE_SNOW[q][0]);
        pisteCol = mix(pisteCol, color(PISTE_SNOW[q][1]), clamp(pisteT.sub(from).div(to - from), 0, 1));
      }
      const onPiste: N = smoothstep(0.42, 0.6, pisteS.r).mul(known);
      // a dark line round each piste, so that it stands out from the ground beside it whatever lies there
      const pisteRim: N = smoothstep(0.16, 0.34, pisteS.r).mul(float(1).sub(smoothstep(0.46, 0.62, pisteS.r))).mul(known);
      const snowMapCol: N = mix(mix(depthCol.mul(0.95), pisteCol.mul(1.35), onPiste), color('#162030'), pisteRim.mul(0.85));
      lit.assign(mix(lit, snowMapCol, U.snowMap.mul(mix(float(0.9), float(1), onPiste)).mul(inside)));
      // fresh snow: white hatching, the lines heavier the more has fallen
      const hatch: N = abs(fract(P.x.add(P.z).div(64)).sub(0.5)).mul(2);
      const hatchW: N = fwidth(P.x.add(P.z).div(64)).mul(2);
      const hatchAt: N = float(1).sub(snowS.g.mul(0.3).add(0.05));
      const freshLine: N = smoothstep(hatchAt.sub(hatchW), hatchAt.add(hatchW), hatch).mul(smoothstep(0.03, 0.1, snowS.g)).mul(float(1).sub(smoothstep(0.35, 0.9, hatchW)));
      lit.assign(mix(lit, vec3(1.0), freshLine.mul(0.62).mul(U.snowMap).mul(inside)));
      // the freezing level, as a line round the mountain: below it rain, above it snow
      const fzw: N = fwidth(P.y).mul(1.5).add(1.2);
      const fzLine: N = float(1).sub(smoothstep(fzw.mul(0.6), fzw.mul(1.3), abs(P.y.sub(U.freezeAlt))));
      lit.assign(mix(lit, color('#e0245e'), fzLine.mul(U.snowMap).mul(inside)));
      // Views map: dull where nothing is seen, through blue to gold where the country opens out
      // below; places open to the setting sun are hatched in orange. (Same picture as the snow map: first byte the
      // view, second the sunset.)
      const vOn: N = U.viewMap.mul(inside);
      const viewCol: N = mix(mix(mix(color('#39424e'), color('#3f7f9e'), smoothstep(0.12, 0.34, snowS.r)), color('#efc750'), smoothstep(0.4, 0.62, snowS.r)), color('#fff3cf'), smoothstep(0.68, 0.92, snowS.r));
      lit.assign(mix(lit, viewCol.mul(0.95), vOn.mul(0.86)));
      const vHatch: N = abs(fract(P.x.sub(P.z).div(46)).sub(0.5)).mul(2);
      const vHatchW: N = fwidth(P.x.sub(P.z).div(46)).mul(2);
      const sunLine: N = smoothstep(float(0.72).sub(vHatchW), float(0.72).add(vHatchW), vHatch).mul(smoothstep(0.5, 0.6, snowS.g)).mul(smoothstep(0.26, 0.34, snowS.r)).mul(float(1).sub(smoothstep(0.35, 0.9, vHatchW)));
      lit.assign(mix(lit, color('#f0762a'), sunLine.mul(0.85).mul(vOn)));
      // Avalanche map: the mountain goes pale, steep open ground a shade darker; the ground each path's
      // biggest slide would cross takes the colour of that path's danger today, and where slides
      // start is hatched. (Third byte of the snow picture: the level; fourth: track or start zone.)
      const dLevel: N = snowS.b.mul(5);
      const dCol: N = mix(mix(mix(mix(color('#8fd16a'), color('#f2d83a'), smoothstep(1.4, 1.6, dLevel)), color('#f29a2e'), smoothstep(2.4, 2.6, dLevel)), color('#e2362e'), smoothstep(3.4, 3.6, dLevel)), color('#7a1420'), smoothstep(4.4, 4.6, dLevel));
      const dOn: N = U.dangerMap.mul(inside);
      const paled: N = mix(lit, vec3(dot(lit, vec3(0.3, 0.5, 0.2))).mul(0.7).add(0.16), dOn.mul(0.85));
      const steepish: N = smoothstep(0.55, 0.62, tanSlope).mul(float(1).sub(smoothstep(1.2, 1.35, tanSlope)));
      const shaded: N = mix(paled, color('#77698c'), steepish.mul(0.3).mul(dOn));
      const inTrack: N = smoothstep(0.22, 0.42, snowS.a);
      const inStart: N = smoothstep(0.72, 0.9, snowS.a);
      const tracked: N = mix(shaded, dCol, inTrack.mul(0.8).mul(dOn));
      const dh: N = P.x.sub(P.z).div(26);
      const dhw: N = fwidth(dh).mul(1.5);
      const dLine: N = float(1).sub(smoothstep(float(0.2), float(0.2).add(dhw), abs(fract(dh).sub(0.5)))).mul(float(1).sub(smoothstep(0.3, 0.8, dhw)));
      lit.assign(mix(tracked, dCol.mul(0.45), dLine.mul(inStart).mul(0.85).mul(dOn)));
      // Contour lines every 20 m, heavier every 100 m; the fine ones fade where they would crowd.
      const cf: N = P.y.div(20);
      const cw: N = fwidth(cf);
      const fine: N = float(1).sub(smoothstep(cw.mul(0.5), cw.mul(1.3), abs(fract(cf.sub(0.5)).sub(0.5)))).mul(float(1).sub(smoothstep(0.22, 0.5, cw)));
      const cf5: N = P.y.div(100);
      const cw5: N = fwidth(cf5);
      const heavy: N = float(1).sub(smoothstep(cw5.mul(0.9), cw5.mul(2.0), abs(fract(cf5.sub(0.5)).sub(0.5)))).mul(float(1).sub(smoothstep(0.3, 0.7, cw5)));
      lit.assign(mix(lit, lit.mul(0.32), max(fine.mul(0.4), heavy.mul(0.72)).mul(U.contours).mul(inside)));
    }
    const rim = smoothstep(0.04, 0.3, cover).mul(float(1).sub(smoothstep(0.55, 0.95, cover)));
    // (not on the Snow map, where the pistes wear the colours of their snow)
    lit.assign(mix(lit, classColour(floor(pisteS.b.add(0.5))), (views ? U.runMap.mul(float(1).sub(U.snowMap)) : U.runMap).mul(max(rim.mul(0.92), cover.mul(0.3)))));
    // the edge of the land that can be built on, shown while a tool is out
    const edgeD: N = max(abs(P.x), abs(P.z)).sub(size / 2 - 8);
    const ew: N = fwidth(edgeD).mul(1.5).add(2.2);
    const edgeLine = float(1).sub(smoothstep(ew.mul(0.5), ew, abs(edgeD))).mul(step(0.4, fract(P.x.add(P.z).div(30))));
    lit.assign(mix(lit, lit.mul(0.5).add(vec3(0.05, 0.06, 0.09)), smoothstep(0, 6, edgeD).mul(0.78).mul(U.runMap)));
    lit.assign(mix(lit, vec3(1.0, 0.93, 0.8), edgeLine.mul(0.9).mul(U.runMap)));
    // landscaping brush: a ring on the ground under the pointer
    const bd: N = length(P.xz.sub(U.brush.xy));
    const bw: N = fwidth(bd).mul(1.6).add(0.5);
    const ringLine = smoothstep(U.brush.z.sub(bw), U.brush.z, bd).mul(float(1).sub(smoothstep(U.brush.z, U.brush.z.add(bw), bd)));
    const disc = float(1).sub(smoothstep(U.brush.z.mul(0.3), U.brush.z, bd));
    lit.assign(mix(lit, vec3(1.0, 0.8, 0.3), ringLine.mul(0.95).add(disc.mul(0.16)).mul(U.brush.w)));
    return lit;
  })();

  // the village's lamplight after dusk: before its doors and below its windows
  if (glow) mat.emissiveNode = Fn(() => {
    const pool: N = villageS.r;
    const lamp: N = vec3(1.0, 0.6, 0.27).mul(pool).mul(U.lamps).mul(0.17).mul(mix(float(0.4), float(1), snow)).mul(nFine.b.mul(0.3).add(0.85));
    // the snowcats' headlights: a pool thrown ahead of each machine, widening as it goes
    const beams: N = float(0).toVar();
    for (const cat of U.cats) {
      const facing: N = cat.zw;
      const lit: N = step(0.5, dot(facing, facing));
      const rel: N = P.xz.sub(cat.xy);
      const fwd: N = dot(rel, facing);
      const side: N = dot(rel, vec2(facing.y.negate(), facing.x));
      const reach: N = smoothstep(1.5, 7, fwd).mul(float(1).sub(smoothstep(16, 46, fwd)));
      const spread: N = fwd.max(0).mul(0.3).add(3.2);
      const across: N = float(1).sub(smoothstep(spread.mul(0.35), spread, side.abs()));
      beams.addAssign(reach.mul(across).mul(lit));
    }
    // floodlights along the night-skiing runs: hard white pools on the snow, duller on bare ground and rock
    const flood: N = floodLight().mul(inside).mul(mix(float(0.3), float(1), snow)).mul(nFine.b.mul(0.16).add(0.92));
    return lamp.add(vec3(1.0, 0.86, 0.62).mul(beams).mul(U.lamps.mul(0.75).add(0.25)).mul(0.11)).add(flood);
  })();

  // Close-up snow relief as a height field in metres: wind-packed ripples running downwind,
  // soft lumps, a little grain, and real ridges for the corduroy on groomed runs.
  const reliefNear: N = float(1).sub(smoothstep(16, 120, length(P.sub(cameraPosition))));
  const snowRelief: N = Fn(() => {
    const wdir: N = normalize(U.wind.add(vec2(1e-3, 0)));
    const along = dot(P.xz, wdir);
    const across = dot(P.xz, vec2(wdir.y.negate(), wdir.x));
    const ripples = texture(noiseTexture, vec2(along.mul(0.035), across.mul(0.16))).g;
    const lumps = texture(noiseTexture, P.xz.mul(0.31)).r;
    const grain = texture(noiseTexture, P.xz.mul(0.9)).b;
    const loose = ripples.mul(0.062).add(lumps.mul(0.045)).add(grain.mul(0.006));
    const groomed = sin(pisteS.g.mul(15.7)).mul(0.011).mul(float(1).sub(cut)).add(grain.mul(0.004)).add(lumps.sub(0.5).mul(0.07).mul(cut));
    const bumps = smoothstep(0.1, 0.95, mogul).mul(0.4).mul(chop).mul(mogulNear);
    // a lane lies a little lower than the snow either side of it, and what is thrown up lines it
    const beside = max(float(1).sub(abs(laneRaw.sub(0.27)).mul(3.8)), 0);
    const trod = beside.mul(lumps.mul(0.1).add(0.1)).sub(lane.mul(0.06)).mul(mogulNear);
    return mix(loose, groomed, rolled).mul(reliefNear).mul(float(1).sub(lane.mul(0.4))).add(bumps).add(trod).mul(snow);
  })();

  // Faceted rock, smooth snow with relief up close.
  mat.normalNode = Fn(() => {
    const facet = rock.mul(float(1).sub(snow.mul(0.6)));
    const base: N = normalize(mix(normalViewGeometry, normalFlat, facet));
    // (no relief beyond the reach of the close-up detail: the tilt below would come to nothing)
    if (!detail) return base;
    // turn the height field into a tilt of the normal using screen-space derivatives
    const dpdx: N = dFdx(positionView);
    const dpdy: N = dFdy(positionView);
    const r1: N = cross(dpdy, base);
    const r2: N = cross(base, dpdx);
    const det: N = dot(dpdx, r1);
    const grad: N = sign(det).mul(dFdx(snowRelief).mul(r1).add(dFdy(snowRelief).mul(r2)));
    return normalize(abs(det).mul(base).sub(grad));
  })();

  // Shadows: the mountain's and the clouds' over everything, as on every material. Where no tree throws
  // a shadow on the ground, the forest floor takes the shade reckoned for it (FOREST_SHADE in lighting.ts),
  // so that a forest does not brighten there: in the square that is beyond the reach of the sun's shadow
  // map; in the band round it everywhere, since the trees out there cast none; and the painted far forest
  // takes the shade of its crowns.
  mat.receivedShadowNode = Fn(([shadow]: N[]) => {
    const f: N = forestShadow(positionWorld);
    const inSquare: N = mix(shadow, mix(float(1), f.z, maskS.g.mul(inside)), beyondShadowMap(positionWorld));
    return inSquare.mul(mix(float(1), f.z, ringS)).mul(mix(float(1), f.y, forestOut)).mul(f.x);
  }) as N;
  return mat;
}
