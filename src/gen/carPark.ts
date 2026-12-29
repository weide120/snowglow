import { HOUSE_SCALE } from './houses';

/**
 * How a car park is laid out: where its cars stand and how they get there. In the model's own
 * measure (HOUSE_SCALE to the metre), the front towards +z. Its road may come from any side: it ends
 * at the edge of the lot, goes on into the nearest lane, and the places in its way stay free.
 */
export interface LotSlot {
  x: number;
  z: number;
  /** which way the nose points: +1 to the front, -1 to the back */
  nose: 1 | -1;
  /** the lane it is reached from */
  lane: number;
}
export const LOT = { hx: 21, hz: 15 };
/** the two lanes, and the link between them */
export const LOT_LANES = [6.2, -7.7];
export const LOT_LINK = 17.6;

export const LOT_SLOTS: LotSlot[] = (() => {
  const out: LotSlot[] = [];
  const row = (z: number, nose: 1 | -1, lane: number, from: number, to: number): void => {
    for (let x = from; x <= to + 0.01; x += 2.62) out.push({ x, z, nose, lane });
  };
  row(1.45, -1, LOT_LANES[0], -19.2, 14);
  row(11.2, 1, LOT_LANES[0], -19.2, -8.6);
  row(11.2, 1, LOT_LANES[0], 4.2, 18);
  row(-2.95, 1, LOT_LANES[1], -19.2, 14);
  row(-12.4, -1, LOT_LANES[1], -19.2, 19.4);
  return out;
})();

/** Where a road comes into a car park. */
export interface LotEntry {
  /** the road, cut off at the edge of the lot (x,z pairs in the world) */
  line: number[];
  /** where it crosses the edge, a point outside it on the way there, and where it meets a lane */
  x: number;
  z: number;
  out: [number, number];
  lane: number;
  laneX: number;
  /** the places in its way */
  shut: Set<number>;
}

/** The road `line` (from the valley road to the lot), where the lot stands at x, z turned by rot. */
export function lotEntry(lot: { x: number; z: number; rot: number }, line: number[]): LotEntry {
  const c = Math.cos(lot.rot);
  const s = Math.sin(lot.rot);
  const into = (x: number, z: number): [number, number] => {
    const dx = x - lot.x;
    const dz = z - lot.z;
    return [(c * dx - s * dz) / HOUSE_SCALE, (s * dx + c * dz) / HOUSE_SCALE];
  };
  const n = line.length / 2;
  let k = 0;
  let q = into(line[0], line[1]);
  while (k + 1 < n) {
    const next = into(line[k * 2 + 2], line[k * 2 + 3]);
    if (Math.abs(next[0]) < LOT.hx && Math.abs(next[1]) < LOT.hz) break;
    q = next;
    k++;
  }
  const inner = k + 1 < n ? into(line[k * 2 + 2], line[k * 2 + 3]) : ([0, 0] as [number, number]);
  // where the last step crosses the edge
  let f = 1;
  for (const [a, b, h] of [[q[0], inner[0], LOT.hx], [q[1], inner[1], LOT.hz]]) {
    if (Math.abs(a) > h && Math.abs(b) < h) f = Math.min(f, 1);
  }
  let lo = 0;
  let hi = f;
  for (let i = 0; i < 24; i++) {
    const m = (lo + hi) / 2;
    if (Math.abs(q[0] + (inner[0] - q[0]) * m) < LOT.hx && Math.abs(q[1] + (inner[1] - q[1]) * m) < LOT.hz) hi = m;
    else lo = m;
  }
  let x = q[0] + (inner[0] - q[0]) * lo;
  let z = q[1] + (inner[1] - q[1]) * lo;
  const side = Math.abs(x) / LOT.hx > Math.abs(z) / LOT.hz;
  let lane = 0;
  let laneX = 0;
  if (side) {
    // from the side: straight into the lane that is nearer
    lane = Math.abs(z - LOT_LANES[0]) < Math.abs(z - LOT_LANES[1]) ? LOT_LANES[0] : LOT_LANES[1];
    z = Math.max(-11.5, Math.min(11.5, z));
    laneX = Math.sign(x) * 18.6;
  } else {
    lane = z > 0 ? LOT_LANES[0] : LOT_LANES[1];
    x = Math.max(-18, Math.min(18, x));
    // (round the ticket hut)
    laneX = z > 0 && x > -7.5 && x < 3 ? (x > -2.5 ? 3.6 : -8.2) : x;
    if (z > 0) x = laneX;
  }
  const out: [number, number] = side ? [x + Math.sign(x) * 3, z] : [x, z + Math.sign(z) * 3];
  const shut = new Set<number>();
  LOT_SLOTS.forEach((p, i) => {
    for (let t = 0; t <= 1.001; t += 0.1) {
      const dx = Math.abs(p.x - (x + (laneX - x) * t));
      const dz = Math.abs(p.z - (z + (lane - z) * t));
      if (dx < 2.7 && dz < 3.1) shut.add(i);
    }
  });
  const cut = line.slice(0, (k + 1) * 2);
  const world = (lx: number, lz: number): [number, number] => [lot.x + (c * lx + s * lz) * HOUSE_SCALE, lot.z + (c * lz - s * lx) * HOUSE_SCALE];
  // (the last points before the edge give way to the bend in)
  while (cut.length > 4) {
    const [ax, az] = into(cut[cut.length - 2], cut[cut.length - 1]);
    if (Math.hypot(ax - out[0], az - out[1]) > 5) break;
    cut.length -= 2;
  }
  cut.push(...world(out[0], out[1]), ...world(side ? x - Math.sign(x) * 0.4 : x, side ? z : z - Math.sign(z) * 0.4));
  return { line: cut, x, z, out, lane, laneX, shut };
}

/** The way from the edge into a place, and the two parts of the way out: backwards into the lane, then forward. */
export function lotWayIn(e: LotEntry, p: LotSlot): [number, number][] {
  const way: [number, number][] = [[e.x, e.z], [e.laneX, e.lane]];
  if (p.lane !== e.lane) way.push([LOT_LINK, e.lane], [LOT_LINK, p.lane]);
  way.push([p.x, p.lane], [p.x, p.z]);
  return way;
}
export function lotWayOut(e: LotEntry, p: LotSlot): { back: [number, number][]; on: [number, number][] } {
  // (backwards away from where it is going, so that the nose comes round to face it)
  const goal = p.lane === e.lane ? e.laneX : LOT_LINK;
  const away = p.x < goal ? -1 : 1;
  const at = Math.max(-19.6, Math.min(19.6, p.x + away * 4.6));
  const on: [number, number][] = [[at, p.lane]];
  if (p.lane !== e.lane) on.push([LOT_LINK, p.lane], [LOT_LINK, e.lane]);
  on.push([e.laneX, e.lane], [e.x, e.z]);
  return { back: [[p.x, p.z], [p.x, p.lane], [at, p.lane]], on };
}
