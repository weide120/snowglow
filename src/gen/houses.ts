import { mulberry32 } from '../core/rng';
import type { World } from './terrain';

/**
 * The village's own houses: where each stands and what kind of house it is. Worked out once
 * for a mountain, from its number alone, so that the simulation and the picture agree on them:
 * the resort may not build over them, villagers open their trades in them, and the renderer
 * draws them from the same list.
 */

/** Houses are drawn larger than life, in step with the trees. */
export const HOUSE_SCALE = 1.45;

export type HouseRole = 'church' | 'lodge' | 'house' | 'farm';
export type HousePlan = 'I' | 'L' | 'T';

export interface House {
  /** its place in `world.houses` */
  id: number;
  x: number;
  y: number;
  z: number;
  /** the way its front looks (rotation about the vertical; 0 is +z) */
  rot: number;
  /** radius of the ground it takes up, metres */
  r: number;
  role: HouseRole;
  place: 'valley' | 'hamlet' | 'lone';
  /** the box the whole house fits in, in the model's own metres (drawn HOUSE_SCALE times larger): across the front, and front to back */
  w: number;
  d: number;
  /** timber storeys over the ground floor: 0 is a cottage, 3 a town house of four storeys */
  floors: number;
  plan: HousePlan;
  /** which way the main ridge runs: 'z' shows a gable to the front, 'x' the eaves */
  ridge: 'x' | 'z';
  /** 0 a plain gable, about 0.4 the clipped gable of a farmhouse, 1 hipped all round */
  hip: number;
  /** the ground floor in bare stone instead of plaster */
  stone: boolean;
  balcony: boolean;
  /** a hay barn under the same roof, behind the rooms */
  barn: boolean;
  /** which side the wing of an L stands on: -1 or 1 */
  side: number;
  /** a low roof of boards weighted with stones, as on old farms */
  stones: boolean;
  /** metres from the middle of the village */
  fromHeart: number;
  /** for its colours and its windows */
  seed: number;
}

/** What the old chalet model drew from the shared stream of numbers, so that every house keeps the place it has always had. */
function drawnBefore(rnd: () => number, w: number, d: number, timberFloors: number): void {
  if (!(rnd() < 0.25)) rnd();
  rnd();
  rnd();
  if (rnd() < 0.7) rnd();
  rnd();
  const lit = (): void => {
    if (rnd() < 0.62) rnd();
  };
  const cols = Math.max(2, Math.round(w / 3.2));
  const doorCol = Math.floor(cols / 2);
  const rows = Math.max(2, Math.round(d / 3.6));
  for (let f = 0; f <= timberFloors; f++) {
    for (let c = 0; c < cols; c++) {
      if (!(f === 0 && c === doorCol)) lit();
      lit();
    }
    for (let c = 0; c < rows; c++) {
      lit();
      lit();
    }
  }
  lit();
  if (rnd() < 0.6) rnd();
}

/** The kind of house that stands on a plot: its plan, height, roof and walls, by where in the village it is. */
function shape(h: House, high: boolean): void {
  const rnd = mulberry32(h.seed);
  const pick = (odds: number[]): number => {
    let q = rnd() * odds.reduce((a, v) => a + v, 0);
    for (let i = 0; i < odds.length; i++) if ((q -= odds[i]) < 0) return i;
    return odds.length - 1;
  };
  const farm = h.role === 'farm';
  // round the church the houses are tall and close; at the edge stand the farms
  const zone = farm ? 3 : h.fromHeart < (high ? 55 : 85) ? 0 : h.fromHeart < (high ? 95 : 140) ? 1 : 2;
  h.floors = [
    [1, 2, 2, 3][pick([2, 3, 3, 3])],
    [0, 1, 2][pick([1, 6, 4])],
    [0, 1, 2][pick([3, 6, 1.5])],
    [0, 1, 2][pick([1, 7, 2])],
  ][zone];
  // (a village on a mountain top keeps low, out of the wind)
  if (high) h.floors = Math.min(2, h.floors);
  h.plan = (['I', 'L', 'T'] as HousePlan[])[pick([[5.5, 3, 1.5], [4.5, 3, 2.5], [5, 2.5, 2.5], [5, 1, 4]][zone])];
  h.barn = h.plan !== 'L' && h.floors <= 2 && rnd() < [0, 0.2, 0.55, 0.85][zone];
  h.ridge = h.plan === 'L' ? 'x' : h.plan === 'T' || h.barn ? 'z' : rnd() < 0.65 ? 'z' : 'x';
  h.hip = [0, 0.4, 1][pick(h.floors >= 2 && h.plan === 'I' && !h.barn ? [5, 3.5, 1.5] : [6, 4, 0])];
  h.stone = rnd() < (high ? 0.6 : [0.45, 0.25, 0.2, 0.3][zone]);
  h.balcony = h.floors >= 1 && rnd() < 0.72;
  h.side = rnd() < 0.5 ? -1 : 1;
  h.stones = (farm || zone === 2) && h.hip === 0 && rnd() < 0.5;
}

/** Whether a place lies on one of the runs the mountain is first given. */
function onStarterRun(world: World, x: number, z: number): boolean {
  for (const run of world.starter.runs) {
    const p = run.points;
    for (let i = 0; i + 3 < p.length; i += 2) {
      const dx = p[i + 2] - p[i];
      const dz = p[i + 3] - p[i + 1];
      const f = Math.max(0, Math.min(1, ((x - p[i]) * dx + (z - p[i + 1]) * dz) / (dx * dx + dz * dz || 1)));
      if (Math.hypot(x - p[i] - dx * f, z - p[i + 1] - dz * f) < run.width / 2 + 12) return true;
    }
  }
  return false;
}

/** Lay out the village: the church, the lodge by the first lift, the houses round the square, a few lone farms along the valley. */
export function layoutHouses(world: World, forestDensity: Float32Array): House[] {
  const rnd = mulberry32(world.seed * 53 + 9);
  // the houses stand where the village is: in the valley, or up on the mountain
  const high = world.hamlet;
  const v = high ?? world.village;
  const half = world.size / 2;
  const S = HOUSE_SCALE;
  const houses: House[] = [];
  const taken: { x: number; z: number; r: number }[] = [];

  // the way up the mountain behind the village, and the way along the valley
  const up = world.uphill;
  const al = { x: -up.z, z: up.x };
  // the heart of the village lies a little to the valley side of its marker
  const hx = high ? v.x : v.x - up.x * 30;
  const hz = high ? v.z : v.z - up.z * 30;

  const place = (x: number, z: number, rot: number, radius: number, role: HouseRole, where: House['place'], w: number, d: number): House | null => {
    for (const p of taken) if (Math.hypot(p.x - x, p.z - z) < p.r + radius) return null;
    const y = Math.min(world.heightAt(x, z), world.heightAt(x + 4, z), world.heightAt(x, z + 4));
    const id = houses.length;
    const h: House = {
      id,
      x,
      y,
      z,
      rot,
      r: radius,
      role,
      place: where,
      w,
      d,
      floors: 1,
      plan: 'I',
      ridge: 'z',
      hip: 0,
      stone: false,
      balcony: true,
      barn: false,
      side: 1,
      stones: false,
      fromHeart: Math.hypot(x - hx, z - hz),
      seed: world.seed * 977 + id * 131 + 5,
    };
    houses.push(h);
    taken.push({ x, z, r: radius });
    return h;
  };

  // keep the first lift's base and the bottom of the first runs free
  const lb = world.starter.liftBase;
  if (!high) taken.push({ x: lb.x + up.x * 20, z: lb.z + up.z * 20, r: 46 });
  for (const p of high ? [] : world.starter.runs) {
    const n = p.points.length / 2;
    for (let i = n - 1; i > n - 3 && i >= 0; i--) taken.push({ x: p.points[i * 2], z: p.points[i * 2 + 1], r: p.width * 0.62 });
  }

  // church at the heart of the village, lodge beside the lift
  place(high ? hx + up.x * 34 : hx - 14, high ? hz + up.z * 34 : hz + 4, 0.5, 20, 'church', high ? 'hamlet' : 'valley', 8.4, 22);
  if (!high) {
    const lodge = place(lb.x + al.x * 56 - up.x * 44, lb.z + al.z * 56 - up.z * 44, -0.5, 26, 'lodge', 'valley', 15, 22);
    if (lodge) {
      lodge.floors = 2;
      drawnBefore(rnd, 15, 22, 2);
    }
  }

  // houses on loose rings around the square, fronts turned toward the centre
  let tries = 0;
  // (a village on a mountain top is a tight knot of houses round its church)
  while (houses.length < (high ? 15 : 22) && tries++ < 500) {
    const a = rnd() * Math.PI * 2;
    const r = high ? 26 + rnd() * 100 : 46 + rnd() * 150;
    const x = hx + Math.cos(a) * r;
    const z = hz + Math.sin(a) * r;
    const k = Math.round((z + half) / world.cell) * world.grid + Math.round((x + half) / world.cell);
    if (world.padCover[k] < 0.3) continue;
    const w = 8.5 + rnd() * 2.8;
    const d = 9.5 + rnd() * 3.5;
    const face = Math.atan2(hx - x, hz - z) + (rnd() - 0.5) * 0.7;
    const h = place(x, z, face, Math.max(w, d) * S * 0.72, 'house', high ? 'hamlet' : 'valley', w, d);
    if (!h) continue;
    const timberFloors = rnd() < 0.3 ? 2 : 1;
    rnd();
    drawnBefore(rnd, w, d, timberFloors);
    shape(h, !!high);
  }

  // a few lone farmsteads in valley clearings
  let lone = 0;
  tries = 0;
  while (lone < 6 && tries++ < 400) {
    // along the valley floor, a little way to either side of it
    const fa = (rnd() - 0.5) * 2600;
    const fb = (rnd() - 0.35) * 700;
    const x = world.village.x + al.x * fa - up.x * fb;
    const z = world.village.z + al.z * fa - up.z * fb;
    if (Math.abs(x) > half - 200 || Math.abs(z) > half - 200) continue;
    const k = Math.round((z + half) / world.cell) * world.grid + Math.round((x + half) / world.cell);
    if (forestDensity[k] > 0.03 || onStarterRun(world, x, z) || world.slopeAt(x, z) > 0.16) continue;
    if (world.heightAt(x, z) < world.lake.level + 2 || Math.hypot(x - world.village.x, z - world.village.z) < 260) continue;
    // clear of the road
    let onRoad = false;
    for (let q = 0; q < world.road.length; q += 8) if (Math.hypot(world.road[q] - x, world.road[q + 1] - z) < 34) onRoad = true;
    if (onRoad) continue;
    const h = place(x, z, rnd() * 6.28, 16, 'farm', 'lone', 9, 11);
    if (!h) continue;
    rnd();
    drawnBefore(rnd, 9, 11, 1);
    shape(h, false);
    lone++;
  }
  return houses;
}

/** A point of a house's own plan (model metres: x across the front, z out of the front door) on the map. */
export function houseLocal(h: { x: number; z: number; rot: number }, lx: number, lz: number): [number, number] {
  const c = Math.cos(h.rot);
  const s = Math.sin(h.rot);
  return [h.x + (lx * c + lz * s) * HOUSE_SCALE, h.z + (-lx * s + lz * c) * HOUSE_SCALE];
}

/** The rectangles a house is made of, in its own plan, front toward +z. */
export interface HouseBlock {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  floors: number;
  ridge: 'x' | 'z';
  hip: number;
  /** the part behind this z is a hay barn (ridge along z only) */
  barnBehind: number | null;
  /** a barn all through: boarded walls, no windows */
  barn: boolean;
}

export interface HouseParts {
  blocks: HouseBlock[];
  /** the front door: its place along the front and the wall it is in */
  doorX: number;
  doorZ: number;
  /** a clear stretch of the front wall beside the door, for a shop window: its middle and its width */
  shopX: number;
  shopW: number;
  /** where a sign hangs out from the front, and how high */
  signX: number;
  signY: number;
  /** the open ground before the door: its middle, and how far out it reaches */
  yardX: number;
  yardZ: number;
}

/** A house's blocks, and where its door, its shop window and its sign are: the same for the picture and for whoever trades there. */
export function houseParts(h: House): HouseParts {
  const { w, d } = h;
  const blocks: HouseBlock[] = [];
  let doorZ = d / 2;
  let frontW = w;
  let frontX = 0;
  if (h.role === 'lodge') {
    blocks.push({ x0: -w / 2, x1: w / 2, z0: -d / 2, z1: d / 2, floors: h.floors, ridge: 'z', hip: 0, barnBehind: null, barn: false });
  } else if (h.plan === 'L') {
    // the long house lies across the back, eaves to the front; a wing comes forward at one end with its gable to the street
    const dm = d * 0.56;
    const ww = w * 0.52;
    const s = h.side;
    blocks.push({ x0: -w / 2, x1: w / 2, z0: -d / 2, z1: -d / 2 + dm, floors: h.floors, ridge: 'x', hip: h.hip, barnBehind: null, barn: false });
    blocks.push({ x0: s > 0 ? w / 2 - ww : -w / 2, x1: s > 0 ? w / 2 : -w / 2 + ww, z0: -d / 2 + dm / 2, z1: d / 2, floors: Math.max(0, h.floors - (h.seed % 3 === 0 ? 1 : 0)), ridge: 'z', hip: 0, barnBehind: null, barn: false });
    frontW = w - ww;
    frontX = -s * (ww / 2);
    doorZ = -d / 2 + dm;
  } else if (h.plan === 'T') {
    // gable to the street, and a wing right across the back: rooms, or on a farm the barn
    const wm = w * 0.64;
    const dc = d * 0.42;
    blocks.push({ x0: -wm / 2, x1: wm / 2, z0: -d / 2 + dc / 2, z1: d / 2, floors: h.floors, ridge: 'z', hip: h.hip, barnBehind: null, barn: false });
    blocks.push({ x0: -w / 2, x1: w / 2, z0: -d / 2, z1: -d / 2 + dc, floors: Math.max(h.barn ? 1 : 0, h.floors - (h.barn ? 0 : 1)), ridge: 'x', hip: 0, barnBehind: null, barn: h.barn });
    frontW = wm;
  } else if (h.ridge === 'x') {
    // eaves to the street: the long side is the front
    const W = Math.max(w, d);
    const D = Math.min(w, d) * 0.92;
    blocks.push({ x0: -W / 2, x1: W / 2, z0: -D / 2, z1: D / 2, floors: h.floors, ridge: 'x', hip: h.hip, barnBehind: null, barn: false });
    frontW = W;
    doorZ = D / 2;
  } else {
    blocks.push({ x0: -w / 2, x1: w / 2, z0: -d / 2, z1: d / 2, floors: h.floors, ridge: 'z', hip: h.hip, barnBehind: h.barn ? -d / 2 + d * 0.4 : null, barn: false });
  }
  // the door a little off the middle, and the wider side of it left for a window
  const off = (h.seed % 2 ? 1 : -1) * frontW * 0.17;
  const doorX = frontX + off;
  const side = -Math.sign(off);
  const from = doorX + side * 0.95;
  const to = frontX + side * (frontW / 2);
  const shopX = (from + to) / 2;
  const shopW = Math.max(1.4, Math.min(3.4, Math.abs(to - from) - 1.3));
  return {
    blocks,
    doorX,
    doorZ,
    shopX,
    shopW,
    signX: frontX + Math.sign(off) * (frontW / 2 - 0.9),
    signY: 2.85,
    yardX: frontX,
    yardZ: doorZ,
  };
}
