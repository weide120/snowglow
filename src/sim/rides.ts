import { World } from '../gen/terrain';

/**
 * Where the long parts of three summer attractions run: the wire of a zip line, out from its
 * tower to a landing down the hill; the rail of an alpine coaster, up the hillside behind its
 * station and back down in bends; and the route of a via ferrata up the rock face it stands
 * under. All follow from the place and the ground alone, so the planner, the tree felling and
 * the picture agree without anything being stored.
 */
export interface RideSite {
  x: number;
  y: number;
  z: number;
  rot: number;
}

/** A point given in a building's own frame (x to its right, z out of its front), on the map. */
export function rideLocal(b: RideSite, lx: number, lz: number): [number, number] {
  const c = Math.cos(b.rot);
  const s = Math.sin(b.rot);
  return [b.x + lx * c + lz * s, b.z - lx * s + lz * c];
}

function inLake(world: World, x: number, z: number): boolean {
  const k = world.lake;
  return world.heightAt(x, z) < k.level + 0.6 && Math.hypot((x - k.x) / (k.rx * 1.3), (z - k.z) / (k.rz * 1.3)) < 1;
}

// ───────────────────────────── the zip line ─────────────────────────────

/** how far ahead of the tower the ground is looked at for the drop, and the furthest the wire reaches */
export const ZIP_REACH = 220;
/** where the wires leave the tower, in its own frame */
export const ZIP_TOP = { y: 9.2, z: 2.2, side: 1.2 };

export interface ZipLine {
  ax: number;
  ay: number;
  az: number;
  ex: number;
  ey: number;
  ez: number;
  /** how far the wire hangs below the straight line at its middle */
  sag: number;
  length: number;
  /** the ground where it lands */
  landing: number;
}

export function zipLine(world: World, b: RideSite): ZipLine {
  const [ax, az] = rideLocal(b, 0, ZIP_TOP.z);
  const ay = b.y + ZIP_TOP.y;
  // it lands where the ground ahead lies lowest
  let far = 120;
  let low = Infinity;
  for (let d = 120; d <= ZIP_REACH; d += 10) {
    const [px, pz] = rideLocal(b, 0, d);
    const h = world.heightAt(px, pz);
    if (h < low - 0.5) {
      low = h;
      far = d;
    }
  }
  const [ex, ez] = rideLocal(b, 0, far);
  const landing = world.heightAt(ex, ez);
  const length = far - ZIP_TOP.z;
  let ey = landing + 3.4;
  let sag = length * 0.045;
  // clear of the ground all the way: a tighter wire first, then a taller frame at the landing
  const clear = (): boolean => {
    for (let k = 1; k < 24; k++) {
      const t = k / 24;
      const [px, pz] = rideLocal(b, 0, ZIP_TOP.z + length * t);
      if (ay + (ey - ay) * t - sag * 4 * t * (1 - t) < world.heightAt(px, pz) + 3.2) return false;
    }
    return true;
  };
  while (!clear() && sag > 0.4) sag *= 0.6;
  while (!clear() && ey < landing + 16) ey += 1.5;
  return { ax, ay, az, ex, ey, ez, sag, length, landing };
}

/** A point on the middle of the wire, `t` from 0 at the tower to 1 at the landing. */
export function zipAt(l: ZipLine, t: number): [number, number, number] {
  return [l.ax + (l.ex - l.ax) * t, l.ay + (l.ey - l.ay) * t - l.sag * 4 * t * (1 - t), l.az + (l.ez - l.az) * t];
}

// ───────────────────────────── the suspension bridge ─────────────────────────────

/**
 * How far a bridge may reach, how far it has to, how deep the ground has to lie under its deck
 * (m), and how deep for its length: a long deck a few metres over a dip is a catwalk, not a bridge.
 */
export const BRIDGE_REACH = 260;
export const BRIDGE_MIN = 60;
export const BRIDGE_DROP = 12;
export const BRIDGE_DEEP = 0.09;

export interface BridgeSpan {
  /** the two ends of the deck, in the world */
  ax: number;
  ay: number;
  az: number;
  ex: number;
  ey: number;
  ez: number;
  length: number;
  /** how far the deck hangs below the straight line at mid-span */
  sag: number;
  /** the ground at its deepest under the deck, metres below it */
  drop: number;
  /** there is a hollow to span from here, and the deck clears the ground */
  ok: boolean;
}

/**
 * The span of a footbridge from its near anchor straight ahead: to the first place where the
 * ground has come back up to about the height it left from, with a hollow under the hanging deck
 * that is deep enough for a deck of that length.
 */
export function bridgeSpan(world: World, b: RideSite): BridgeSpan {
  const [ax, az] = rideLocal(b, 0, 3);
  const ay = b.y + 0.5;
  let low = Infinity;
  for (let d = 12; d <= BRIDGE_REACH; d += 3) {
    const [ex, ez] = rideLocal(b, 0, d);
    const h = world.heightAt(ex, ez);
    low = Math.min(low, h);
    // (the far end may stand a little higher or lower: a long deck can climb)
    if (d < BRIDGE_MIN || Math.abs(h - b.y) > Math.max(6, 0.06 * d) || Math.min(h, b.y) - low < BRIDGE_DROP) continue;
    const ey = h + 0.5;
    const length = d - 3;
    const sag = length * 0.03;
    let drop = 0;
    let clear = true;
    for (let k = 1; k < 40 && clear; k++) {
      const t = k / 40;
      const y = ay + (ey - ay) * t - sag * 4 * t * (1 - t);
      const g = world.heightAt(ax + (ex - ax) * t, az + (ez - az) * t);
      drop = Math.max(drop, y - g);
      if (t > 0.1 && t < 0.9 && y - g < 2.5) clear = false;
    }
    // a rim the deck would run into, or a dip too shallow for a deck this long: look further out
    if (!clear || drop < Math.max(BRIDGE_DROP, BRIDGE_DEEP * length)) continue;
    return { ax, ay, az, ex, ey, ez, length, sag, drop, ok: !inLake(world, ex, ez) };
  }
  const [ex, ez] = rideLocal(b, 0, BRIDGE_MIN);
  return { ax, ay, az, ex, ey: ay, ez, length: BRIDGE_MIN - 3, sag: 2, drop: Math.max(0, b.y - low), ok: false };
}

/** A point on the middle of the deck, `t` from 0 at the near end to 1 at the far one. */
export function bridgeAt(s: BridgeSpan, t: number): [number, number, number] {
  return [s.ax + (s.ex - s.ax) * t, s.ay + (s.ey - s.ay) * t - s.sag * 4 * t * (1 - t), s.az + (s.ez - s.az) * t];
}

// ───────────────────────────── the coaster ─────────────────────────────

/** where the rail leaves the station and comes back into it, in the station's own frame */
export const COASTER_STATION = { out: 6.2, z: -3, y: 0.75 };
/** how far to the side of the station the climb goes straight up the hill, and how far to the other side the bends on the way down swing */
const COASTER_CLIMB = 22;
const COASTER_SWING = 26;
/** the radius of the turn at the top, and how far apart the points of the rail are taken */
const COASTER_TURN = 7;
const COASTER_STEP = 2.2;

export interface CoasterTrack {
  /** x, y, z of the middle of the rail about every two metres, from the station round and back to it */
  line: Float32Array;
  count: number;
  length: number;
  /** the sample at the top of the climb */
  top: number;
  /** how far up the hill it goes */
  reach: number;
}

export function coasterTrack(world: World, b: RideSite): CoasterTrack {
  const half = world.size / 2;
  // the station stands square to the hill, its front down it: `u` metres up the hill behind it, `v` across, to the side the sleds leave by
  const at = (u: number, v: number): [number, number] => rideLocal(b, v, -u);
  const fine = (x: number, z: number): boolean => Math.abs(x) < half - 40 && Math.abs(z) < half - 40 && !inLake(world, x, z);
  // how far up it climbs: as far as the hill goes on rising at a pitch the rail can take, 180 m at most
  let reach = 40;
  for (let L = 60; L <= 180; L += 20) {
    const [x0, z0] = at(L - 20, COASTER_CLIMB);
    const [x1, z1] = at(L + 12, COASTER_CLIMB);
    const [x2, z2] = at(L, -COASTER_SWING);
    if (!fine(x1, z1) || !fine(x2, z2)) break;
    const rise = world.heightAt(x1, z1) - world.heightAt(x0, z0);
    if (rise / 32 > 0.62 || rise < -2) break;
    reach = L;
  }
  const L = reach;
  const u0 = -COASTER_STATION.z;
  const out = COASTER_STATION.out;
  // the way round, drawn from straights, arcs and one long swinging descent, so that no bend is tighter than a sled can take
  const uv: number[] = [];
  const rad = Math.PI / 180;
  // out of the station, and round onto the climb
  const r1 = COASTER_CLIMB - (out + 7);
  for (let v = out; v < out + 7; v += 1) uv.push(u0, v);
  for (let a = 0; a < 90; a += 6) uv.push(u0 + r1 - r1 * Math.cos(a * rad), out + 7 + r1 * Math.sin(a * rad));
  // straight up one side of the hill
  for (let u = u0 + r1; u < L; u += 1) uv.push(u, COASTER_CLIMB);
  // round at the top
  for (let a = 0; a < 180; a += 8) uv.push(L + COASTER_TURN * Math.sin(a * rad), COASTER_CLIMB - COASTER_TURN + COASTER_TURN * Math.cos(a * rad));
  // down the other side, swinging from side to side: an odd number of bends, so that it ends on the far side, where the way home is
  const vS = COASTER_CLIMB - 2 * COASTER_TURN;
  const r2 = 8.8;
  const uE = u0 + r2;
  const vE = -out - 2 - r2;
  let bends = Math.max(1, Math.floor((L - uE) / 27));
  if (bends % 2 === 0) bends--;
  const n = Math.ceil((L - uE) / 0.8);
  for (let k = 0; k < n; k++) {
    const f = k / n;
    uv.push(L - (L - uE) * f, (vS + vE) / 2 + ((vS - vE) / 2) * Math.cos(Math.PI * bends * f));
  }
  // and round into the far end of the platform
  for (let a = 0; a < 90; a += 6) uv.push(uE - r2 * Math.sin(a * rad), vE + r2 - r2 * Math.cos(a * rad));
  for (let v = vE + r2; v < -out; v += 1) uv.push(u0, v);
  uv.push(u0, -out);
  // a point about every two metres along it
  const flat: number[] = [];
  {
    const first = at(uv[0], uv[1]);
    flat.push(first[0], first[1]);
    let carry = 0;
    for (let k = 2; k < uv.length; k += 2) {
      const du = uv[k] - uv[k - 2];
      const dv = uv[k + 1] - uv[k - 1];
      const d = Math.hypot(du, dv);
      if (d < 1e-6) continue;
      let s = COASTER_STEP - carry;
      while (s <= d) {
        const q = at(uv[k - 2] + (du * s) / d, uv[k - 1] + (dv * s) / d);
        flat.push(q[0], q[1]);
        s += COASTER_STEP;
      }
      carry = d - (s - COASTER_STEP);
    }
    const last = at(u0, -out);
    if (Math.hypot(flat[flat.length - 2] - last[0], flat[flat.length - 1] - last[1]) < 0.6) flat.length -= 2;
    flat.push(last[0], last[1]);
  }
  const count = flat.length / 2;
  // it rides on low posts over the ground, evened out so that the rail does not copy every hollow
  const ground = new Float32Array(count);
  let ys = new Float32Array(count);
  for (let i = 0; i < count; i++) ys[i] = ground[i] = world.heightAt(flat[i * 2], flat[i * 2 + 1]);
  for (let pass = 0; pass < 3; pass++) {
    const next = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      let sum = 0;
      let n = 0;
      for (let k = -3; k <= 3; k++) {
        const j = i + k;
        if (j < 0 || j >= count) continue;
        sum += ys[j];
        n++;
      }
      next[i] = Math.max(ground[i], sum / n);
    }
    ys = next;
  }
  const line = new Float32Array(count * 3);
  const home = b.y + COASTER_STATION.y;
  let length = 0;
  let top = 0;
  for (let i = 0; i < count; i++) {
    // level with the platform at either end, easing onto the hill over the first and last few metres
    const end = Math.min(i, count - 1 - i);
    const k = Math.min(1, end / 7);
    const y = home + (ys[i] + 0.85 - home) * k * k * (3 - 2 * k);
    line[i * 3] = flat[i * 2];
    line[i * 3 + 1] = y;
    line[i * 3 + 2] = flat[i * 2 + 1];
    if (i > 0) length += Math.hypot(flat[i * 2] - flat[i * 2 - 2], flat[i * 2 + 1] - flat[i * 2 - 1]);
    if (y > line[top * 3 + 1]) top = i;
  }
  return { line, count, length, top, reach };
}

// ───────────────────────────── the iron way ─────────────────────────────

/** how far from the hut the rock may stand, and the least a face has to rise to be worth a route */
export const FERRATA_REACH = 110;
export const FERRATA_MIN_RISE = 20;

export interface FerrataRoute {
  /** x, y, z of the rock under the route about every two and a half metres, from its foot to its top */
  line: Float32Array;
  count: number;
  /** how far it climbs, and how long the way up is */
  rise: number;
  length: number;
  /** the steepest ground found within reach, as a grade */
  wall: number;
}

export function ferrataRoute(world: World, b: RideSite): FerrataRoute {
  const half = world.size / 2;
  // the steepest ground within reach of the hut: that is the face
  let wall = 0;
  let x = b.x;
  let z = b.z;
  for (let a = 0; a < 16; a++) {
    const ax = Math.sin((a / 16) * Math.PI * 2);
    const az = Math.cos((a / 16) * Math.PI * 2);
    for (const d of [40, 75, FERRATA_REACH]) {
      const g = Math.abs(world.heightAt(b.x + ax * (d + 9), b.z + az * (d + 9)) - world.heightAt(b.x + ax * (d - 9), b.z + az * (d - 9))) / 18;
      if (g > wall) {
        wall = g;
        x = b.x + ax * d;
        z = b.z + az * d;
      }
    }
  }
  const slope = (px: number, pz: number): [number, number, number] => {
    const e = 5;
    const gx = (world.heightAt(px + e, pz) - world.heightAt(px - e, pz)) / (2 * e);
    const gz = (world.heightAt(px, pz + e) - world.heightAt(px, pz - e)) / (2 * e);
    return [gx, gz, Math.hypot(gx, gz)];
  };
  // down to the foot of it
  for (let k = 0; k < 24; k++) {
    const [gx, gz, g] = slope(x, z);
    if (g < 0.6) break;
    x -= (gx / g) * 3;
    z -= (gz / g) * 3;
  }
  // and up, as far as it stays steep: straight up the fall of the rock, a little from side to side as a route finds its holds
  const pts: number[] = [];
  let y = world.heightAt(x, z);
  const y0 = y;
  let length = 0;
  pts.push(x, y, z);
  for (let k = 0; k < 90; k++) {
    const [gx, gz, g] = slope(x, z);
    if (g < 1e-3 || (g < 0.5 && k > 2)) break;
    const sway = Math.sin(k * 0.8) * 0.8;
    const nx = x + (gx / g) * 2 - (gz / g) * sway;
    const nz = z + (gz / g) * 2 + (gx / g) * sway;
    if (Math.abs(nx) > half - 30 || Math.abs(nz) > half - 30) break;
    const ny = world.heightAt(nx, nz);
    if (ny < y - 0.4) break;
    length += Math.hypot(nx - x, ny - y, nz - z);
    x = nx;
    y = ny;
    z = nz;
    pts.push(x, y, z);
    if (y - y0 > 120) break;
  }
  return { line: Float32Array.from(pts), count: pts.length / 3, rise: y - y0, length, wall };
}
