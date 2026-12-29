import { BUILDING_TYPES, Building, BuildingKind, Resort } from './resort';
import { bridgeAt } from './rides';

/**
 * Things to see and do: the rink, the baths, a platform out over the drop, a bridge, a coaster.
 * Nobody is counted at one of them who did not walk up to it. People who pass, on skis or on
 * foot, and fancy it, go in, stay a while and pay at its till; whoever is there is on the map,
 * about the place or on the ride. Here: how long a visit lasts, how many each holds at once, who
 * goes when, and where they stand.
 */
export interface SightType {
  /** seconds a visit lasts (480 to the hour) */
  stay: number;
  /** how many it holds at once */
  room: number;
  /** people who came to ski go in only once their skiing is over */
  after?: boolean;
  /** how much it draws people who are on foot, from a lift's ride away (0..1) */
  lure: number;
  /** while they are there: in the house (unseen), about the place, or on the ride (drawn on its rail, wire or rock) */
  where: 'in' | 'about' | 'ride';
}

export const SIGHTS: Partial<Record<BuildingKind, SightType>> = {
  rink: { stay: 330, room: 24, after: true, lure: 0.25, where: 'about' },
  spa: { stay: 560, room: 40, after: true, lure: 0.35, where: 'in' },
  view: { stay: 110, room: 14, lure: 0.8, where: 'about' },
  lido: { stay: 640, room: 40, lure: 0.6, where: 'about' },
  ropes: { stay: 460, room: 16, lure: 0.35, where: 'about' },
  coaster: { stay: 150, room: 10, lure: 0.5, where: 'ride' },
  zip: { stay: 130, room: 6, lure: 0.35, where: 'ride' },
  ferrata: { stay: 620, room: 8, lure: 0.25, where: 'ride' },
  launch: { stay: 300, room: 3, lure: 0.15, where: 'ride' },
  kinder: { stay: 380, room: 14, lure: 0, where: 'about' },
  bridge: { stay: 120, room: 18, lure: 0.7, where: 'about' },
  chapel: { stay: 90, room: 10, lure: 0.45, where: 'about' },
  // (a reservoir is a bathing pond once the snow has gone)
  reservoir: { stay: 420, room: 16, lure: 0.2, where: 'about' },
};

/** Is this something people walk up to for its own sake? (The resort's own: a villager's house is the villager's.) */
export const isSight = (b: { kind: BuildingKind; owner?: string }): boolean => !b.owner && SIGHTS[b.kind] !== undefined;

/** What a visit costs at the till, euros. */
export const sightFee = (b: Building): number => BUILDING_TYPES[b.kind].spend * [0.8, 1, 1.28][b.price];

/**
 * The share of people passing with time in hand who go in: by who they are (came to ski or on
 * foot, a day visitor or a guest from the beds, how well they ski), by the sky, by the price.
 */
export function sightFancy(resort: Resort, b: Building, who: { foot: boolean; lodger: boolean; skill: number }, sky: { sunny: number; rain: number; cold: number; murk: number }): number {
  const sun = sky.sunny;
  const { foot, lodger } = who;
  /** [came to ski, on foot], and what a guest from the beds adds: they have the time */
  const of = (ski: number, walk: number, beds: number): number => (foot ? walk : ski) + (lodger ? beds : 0);
  let p = 0;
  switch (b.kind) {
    case 'rink':
      p = of(0.04, 0.06, 0.35);
      break;
    case 'spa':
      // fullest on the days the weather is foul
      p = of(0.08, 0.12, 0.45) * (1 + 0.8 * Math.max(sky.rain, sky.cold));
      break;
    case 'view':
      // the better the view, the more walk out for it; nobody pays to look into cloud
      p = of(0.1, 0.3, 0.15) * (0.5 + b.view) * (0.35 + 0.65 * sun) * (1 - 0.8 * sky.murk);
      break;
    case 'lido':
      p = of(0, 0.2, 0.45) * (0.12 + 0.88 * sun);
      break;
    case 'ropes':
      p = of(0, 0.08, 0.2) * (0.4 + 0.6 * sun);
      break;
    case 'coaster':
      p = of(0.06, 0.15, 0.25) * (0.5 + 0.5 * sun);
      break;
    case 'zip':
      p = of(0.03, 0.07, 0.12) * (0.5 + 0.5 * sun);
      break;
    case 'ferrata':
      // for the sure-footed
      p = who.skill >= 1 ? of(0, 0.05, 0.08) * (0.2 + 0.8 * sun) : 0;
      break;
    case 'launch':
      // passengers fly on a fine day
      p = of(0.006, 0.02, 0.04) * Math.max(0, sun - 0.25) * 1.33;
      break;
    case 'kinder':
      // families: among those who are learning most of all
      p = foot ? 0 : ([0.24, 0.09, 0.03, 0.02][who.skill] + (lodger ? 0.1 : 0)) * (resort.kinderWithCarpet(b) ? 1.3 : 1);
      break;
    case 'bridge':
      // the deeper the drop under it, the more walk out
      p = of(0.07, 0.35, 0.2) * (0.4 + 0.6 * sun) * Math.min(1.4, Math.max(0.5, resort.bridgeOf(b).drop / 35));
      break;
    case 'chapel':
      p = of(0.03, 0.3, 0.12) * (0.3 + 0.7 * sun);
      break;
    case 'reservoir':
      p = of(0, 0.08, 0.15) * (0.1 + 0.9 * sun);
      break;
    default:
      return 0;
  }
  return Math.min(0.95, p * [1.2, 1, 0.75][b.price]);
}

/** The scale the houses are drawn at: what is given here in a model's own measure is that much bigger on the map. */
const S = 1.45;

export interface SightSpot {
  x: number;
  z: number;
  /** how high they stand, where it is not the ground (a deck, the ice): metres above the sea; NaN on the ground */
  y: number;
  /** which way they face */
  hx: number;
  hz: number;
  pose: 'stand' | 'walk' | 'ski' | 'sit';
}

/**
 * Where the visitor in place `slot` is, `t` seconds into the day: skaters go round the ice,
 * people walk out along a bridge and back, the rest stand where there is something to look at.
 */
export function sightSpot(resort: Resort, b: Building, slot: number, t: number, out: SightSpot): void {
  const c = Math.cos(b.rot);
  const s = Math.sin(b.rot);
  /** from the model's own frame (x to its right, z out of its front), in its own measure */
  const put = (lx: number, lz: number, fx: number, fz: number): void => {
    out.x = b.x + (lx * c + lz * s) * S;
    out.z = b.z + (-lx * s + lz * c) * S;
    const n = Math.hypot(fx, fz) || 1;
    out.hx = (fx * c + fz * s) / n;
    out.hz = (-fx * s + fz * c) / n;
  };
  out.y = NaN;
  out.pose = 'stand';
  /** a number of the place's own, the same every time: for who stands where */
  const own = (k: number): number => {
    const v = Math.sin((slot + 1) * 12.9898 + k * 78.233 + b.id * 3.7) * 43758.5453;
    return v - Math.floor(v);
  };
  switch (b.kind) {
    case 'rink': {
      // round the ice, the fast ones on the outside
      const lane = slot % 3;
      const rx = 6.6 - lane * 1.5;
      const rz = 3.7 - lane * 0.9;
      const a = slot * 2.399 + (t * (2.1 - lane * 0.35)) / (rx * S);
      put(Math.sin(a) * rx, 1.9 + Math.cos(a) * rz, Math.cos(a) * rx, -Math.sin(a) * rz);
      out.y = b.y + 0.24;
      out.pose = 'walk';
      return;
    }
    case 'view': {
      // out on the walkway: the head at its tip first, then along the rails, all looking out
      const slope = 0.2;
      const along = (x: number, d: number, fx: number, fz: number): void => {
        put(x, -1.6 + d * Math.cos(slope), fx, fz);
        out.y = b.y + (0.9 + d * Math.sin(slope)) * S + 0.02;
      };
      if (slot < 7) {
        const a = (slot - 3) * 0.62;
        along(Math.sin(a) * 1.75, 12.2 + Math.cos(a) * 1.75, Math.sin(a), Math.cos(a));
      } else {
        const k = slot - 7;
        const side = k % 2 ? 1 : -1;
        along(side * 0.8, 9.2 - Math.floor(k / 2) * 1.5, side, 0.25);
      }
      return;
    }
    case 'bridge': {
      // out over the drop and back, at a walk
      const span = resort.bridgeOf(b);
      const lap = Math.max(60, (span.length * 2) / 0.9);
      const u = ((t + own(1) * lap) % lap) / lap;
      const back = u > 0.5;
      const f = 0.08 + 0.84 * (back ? 2 - 2 * u : 2 * u);
      const p = bridgeAt(span, f);
      const side = (slot % 2 ? 1 : -1) * 0.45;
      const dx = (span.ex - span.ax) / (span.length || 1);
      const dz = (span.ez - span.az) / (span.length || 1);
      out.x = p[0] - dz * side;
      out.z = p[2] + dx * side;
      out.y = p[1] + 0.05;
      out.hx = back ? -dx : dx;
      out.hz = back ? -dz : dz;
      out.pose = 'walk';
      return;
    }
    case 'lido': {
      // on the sand, a few out on the jetty
      if (slot % 6 === 5) {
        const k = Math.floor(slot / 6);
        put((k % 2 ? 1 : -1) * 0.5, 6 + (k % 5) * 1.9, k % 2 ? 1 : -1, 0.4);
        out.y = b.y + 0.55 * S + 0.02;
      } else {
        put(-8.2 + own(1) * 16.4, -1.4 + own(2) * 5.6, own(3) - 0.5, 1);
        out.y = b.y + 0.12 * S + 0.02;
        if (slot % 3 === 0) out.pose = 'sit';
      }
      return;
    }
    case 'kinder': {
      // round the snow garden on little skis, through the hoops
      const rx = 4.6 - (slot % 2) * 1.4;
      const rz = 3.4 - (slot % 2) * 1.0;
      const a = slot * 2.399 + (t * 0.55) / (rx * S);
      put(-1.4 + Math.sin(a) * rx, 1.2 + Math.cos(a) * rz, Math.cos(a) * rx, -Math.sin(a) * rz);
      out.pose = 'ski';
      return;
    }
    case 'ropes': {
      // up on the platforms round the poles, at both heights; whoever is over that waits below
      const posts = [[-5.5, -3.5], [0, -5.2], [5.5, -3.2], [4.6, 3.4], [-1.0, 4.8], [-6.0, 2.2]];
      if (slot < 12) {
        const p = posts[slot % 6];
        put(p[0] + (own(1) - 0.5) * 1.1, p[1] + (own(2) - 0.5) * 1.1, own(3) - 0.5, own(4) - 0.5);
        out.y = b.y + ((slot < 6 ? 3.2 : 6.4) + 0.12) * S + 0.02;
      } else {
        const a = (own(1) - 0.5) * 2.6;
        put(Math.sin(a) * 9, Math.cos(a) * 9, -Math.sin(a), -Math.cos(a));
      }
      return;
    }
    case 'chapel': {
      // in front of it, some looking at it and some out over the valley
      const a = (own(1) - 0.5) * 1.9;
      const r = 4.6 + own(2) * 2.6;
      const outward = slot % 2 === 0;
      put(Math.sin(a) * r, Math.cos(a) * r, outward ? Math.sin(a) : -Math.sin(a), outward ? Math.cos(a) : -Math.cos(a));
      return;
    }
    case 'reservoir': {
      // on the bank, looking at the water
      const a = own(1) * Math.PI * 2;
      const r = BUILDING_TYPES[b.kind].radius / S + 1.2 + own(2) * 1.5;
      put(Math.sin(a) * r, Math.cos(a) * r, -Math.sin(a), -Math.cos(a));
      if (slot % 3 === 0) out.pose = 'sit';
      return;
    }
    default: {
      // about the place, in front of it
      const a = (own(1) - 0.5) * 2.6;
      const r = BUILDING_TYPES[b.kind].radius / S + 0.5 + own(2) * 2.4;
      put(Math.sin(a) * r, Math.cos(a) * r, -Math.sin(a), -Math.cos(a));
    }
  }
}
