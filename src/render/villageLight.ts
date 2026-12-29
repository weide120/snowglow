import * as THREE from 'three/webgpu';
import { HOUSE_SCALE, houseParts } from '../gen/houses';
import { World } from '../gen/terrain';

/**
 * The old village's ground, worked out once for a mountain as a picture laid over it. Red: the light
 * thrown on it after dusk, a pool before each door and under each street lamp, and a faint spill below
 * the windows; between the houses it is dark. Green: how far it is lane, trodden and swept, 1 in the
 * middle of one and falling away over its edges.
 */
export interface VillageLight {
  tex: THREE.DataTexture;
  /** the north-west corner of the picture and its side, m */
  x0: number;
  z0: number;
  span: number;
}

const RES = 1024;
/** how far the light of a door and of the windows carries, m */
const DOOR = 11;
const SPILL = 8;
const LAMP = 12;

const made = new WeakMap<World, VillageLight>();

export function villageLight(world: World): VillageLight {
  const had = made.get(world);
  if (had) return had;
  const houses = world.houses.filter((h) => h.place !== 'lone');
  let x0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let z1 = -Infinity;
  for (const h of houses) {
    x0 = Math.min(x0, h.x - h.r - 20);
    z0 = Math.min(z0, h.z - h.r - 20);
    x1 = Math.max(x1, h.x + h.r + 20);
    z1 = Math.max(z1, h.z + h.r + 20);
  }
  for (const l of world.lanes?.lanes ?? []) {
    for (let i = 0; i + 1 < l.pts.length; i += 2) {
      x0 = Math.min(x0, l.pts[i] - 8);
      z0 = Math.min(z0, l.pts[i + 1] - 8);
      x1 = Math.max(x1, l.pts[i] + 8);
      z1 = Math.max(z1, l.pts[i + 1] + 8);
    }
  }
  if (!houses.length) x0 = z0 = x1 = z1 = 0;
  const span = Math.max(1, x1 - x0, z1 - z0);
  const light = new Float32Array(RES * RES);
  const S = HOUSE_SCALE;
  for (const h of houses) {
    const c = Math.cos(h.rot);
    const s = Math.sin(h.rot);
    const church = h.role === 'church';
    const parts = church ? null : houseParts(h);
    // the church's door is in its tower
    const doorX = (parts ? parts.doorX : 0) * S;
    const doorZ = (parts ? parts.doorZ : 13) * S;
    const hw = (h.w / 2) * S;
    const hd = (h.d / 2) * S;
    const reach = Math.hypot(hw, hd) + 14 * S + DOOR;
    const i0 = Math.max(0, Math.floor(((h.x - reach - x0) / span) * RES));
    const i1 = Math.min(RES - 1, Math.ceil(((h.x + reach - x0) / span) * RES));
    const j0 = Math.max(0, Math.floor(((h.z - reach - z0) / span) * RES));
    const j1 = Math.min(RES - 1, Math.ceil(((h.z + reach - z0) / span) * RES));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const dx = x0 + ((i + 0.5) / RES) * span - h.x;
        const dz = z0 + ((j + 0.5) / RES) * span - h.z;
        // in the house's own frame, its front toward +z
        const u = dx * c - dz * s;
        const v = dx * s + dz * c;
        const wall = Math.hypot(Math.max(0, Math.abs(u) - hw), Math.max(0, Math.abs(v) - hd));
        const spill = Math.max(0, 1 - wall / SPILL);
        // (the lamp hangs on the wall: nothing of it goes round behind)
        const front = v - doorZ;
        const door = front < -1 ? 0 : Math.max(0, 1 - Math.hypot(u - doorX, front - 1.5) / DOOR);
        light[j * RES + i] += spill * spill * 0.3 + door * door * 0.85;
      }
    }
  }
  const cell = span / RES;
  /** go over the points of the picture within `r` of a stretch from a to b */
  const over = (ax: number, az: number, bx: number, bz: number, r: number, fn: (k: number, d: number) => void): void => {
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - r - x0) / cell));
    const i1 = Math.min(RES - 1, Math.ceil((Math.max(ax, bx) + r - x0) / cell));
    const j0 = Math.max(0, Math.floor((Math.min(az, bz) - r - z0) / cell));
    const j1 = Math.min(RES - 1, Math.ceil((Math.max(az, bz) + r - z0) / cell));
    const dx = bx - ax;
    const dz = bz - az;
    const l2 = dx * dx + dz * dz || 1;
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const x = x0 + (i + 0.5) * cell;
        const z = z0 + (j + 0.5) * cell;
        const f = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
        const d = Math.hypot(x - ax - dx * f, z - az - dz * f);
        if (d < r) fn(j * RES + i, d);
      }
    }
  };
  for (const l of world.yards?.lamps ?? []) over(l.x, l.z, l.x, l.z, LAMP, (k, d) => (light[k] += (1 - d / LAMP) ** 2 * 0.95));
  const lane = new Float32Array(RES * RES);
  // (half way down where the lane's edge is: the edge is then drawn ragged in the material)
  const EDGE = 1.3;
  const L = world.lanes;
  for (const l of L?.lanes ?? []) {
    for (let i = 0; i + 3 < l.pts.length; i += 2) {
      over(l.pts[i], l.pts[i + 1], l.pts[i + 2], l.pts[i + 3], l.half + EDGE, (k, d) => (lane[k] = Math.max(lane[k], Math.min(1, (l.half + EDGE - d) / (EDGE * 2)))));
    }
  }
  const sq = L?.square;
  if (sq) {
    over(sq.x, sq.z, sq.x, sq.z, sq.r + EDGE, (k, d) => {
      const v = Math.min(1, (sq.r + EDGE - d) / (EDGE * 2));
      lane[k] = Math.max(lane[k], v);
    });
  }
  const data = new Uint8Array(RES * RES * 2);
  for (let k = 0; k < RES * RES; k++) {
    // (nothing at the rim, so that nothing runs on beyond the picture)
    const i = k % RES;
    const j = (k - i) / RES;
    if (i < 1 || j < 1 || i > RES - 2 || j > RES - 2) continue;
    data[k * 2] = Math.round(Math.min(1, light[k]) * 255);
    data[k * 2 + 1] = Math.round(lane[k] * 255);
  }
  const tex = new THREE.DataTexture(data, RES, RES, THREE.RGFormat, THREE.UnsignedByteType);
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  const out: VillageLight = { tex, x0, z0, span };
  made.set(world, out);
  return out;
}
