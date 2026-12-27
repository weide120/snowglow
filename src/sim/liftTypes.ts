/** The kinds of lift the player can build. Everything that differs between them lives here. */

export type LiftTypeId = 'carpet' | 'drag' | 'chair' | 'chair4' | 'chair6' | 'chair8' | 'gondola' | 'gondola10' | 'tricable';
export const LIFT_ORDER: LiftTypeId[] = ['carpet', 'drag', 'chair', 'chair4', 'chair6', 'chair8', 'gondola', 'gondola10', 'tricable'];

/** Extras that can be fitted to a lift after it is built. */
export type AddonId = 'bubble' | 'heated';

export interface Addon {
  id: AddonId;
  name: string;
  /** one line for the lift's panel */
  blurb: string;
  /** cost to fit, per chair or cabin on the line */
  costPerCarrier: number;
  /** extra running cost per hour of operation */
  runningPerHour: number;
  /** change to the wind limit, km/h */
  wind: number;
}

export const ADDONS: Record<AddonId, Addon> = {
  bubble: {
    id: 'bubble',
    name: 'Bubbles',
    blurb: 'Tinted covers that fold down over the riders. They keep out wind, snow and cold, and catch a little more wind.',
    costPerCarrier: 900,
    runningPerHour: 6,
    wind: -5,
  },
  heated: {
    id: 'heated',
    name: 'Heated seats',
    blurb: 'Warm seats: riders arrive at the top comfortable on the coldest days.',
    costPerCarrier: 450,
    runningPerHour: 14,
    wind: 0,
  },
};

export interface LiftType {
  id: LiftTypeId;
  name: string;
  /** short name for buttons */
  short: string;
  /** one line for the build panel */
  blurb: string;
  /** a few sentences on what this kind of ropeway is, what it is for and where it falls short */
  about: string;
  /** line speed, m/s */
  speed: number;
  /** distance between carriers on the cable, m */
  spacing: number;
  /** people per carrier */
  seats: number;
  /** riders stay on the snow and are pulled: the line must climb all the way over skiable ground */
  surface: boolean;
  /** usual distance between towers, m */
  towerSpacing: number;
  /** usual and greatest cable height above the ground at a tower, m */
  towerHeight: number;
  maxTowerHeight: number;
  /** height of the cable above the station floor, m (matches the station model) */
  cableHeight: number;
  /** least height of the cable above the ground anywhere along a span, m */
  clearance: number;
  /** half the gap between the up and down cables, m */
  lineOffset: number;
  minLength: number;
  maxLength: number;
  /** steepest average line, rise over run */
  maxGrade: number;
  /** how many mid-stations the line may have: people get on and off at each, and the line may bend there */
  maxBends: number;
  /**
   * How it is built and drawn. 'timber' is the alpine station of wood and concrete, 'glass' the
   * glazed hall of the newest lifts; a 'tricable' line has two fixed ropes the cabins roll on and
   * a third that pulls them, on a few very tall towers.
   */
  look: 'carpet' | 'drag' | 'chair' | 'timber' | 'glass' | 'tricable';
  /** half-width of the strip of forest cut for the line, m */
  corridor: number;
  /** wind at which the lift has to stop, km/h */
  windLimit: number;
  /** what it is to ride and to look at: pulled along the snow, an open chair, or a closed cabin */
  family: 'drag' | 'chair' | 'cabin';
  /**
   * The share of each chair or cabin that may be filled on the way down: nobody rides a drag lift
   * down, a chairlift takes people down in every other seat, a cabin is as full down as up.
   * (In summer, with no skis to manage, every seat is used both ways.)
   */
  down: number;
  /** extras this lift can take */
  addons: AddonId[];
  /** build cost: each station, each metre of line, each tower */
  costStation: number;
  costPerMetre: number;
  costPerTower: number;
  /** power and wear per hour of operation */
  runningPerHour: number;
  /** wages of the crew on a day the lift opens */
  staffPerDay: number;
  /** how pleasant the ride is: a T-bar is a chore (-1), a gondola a treat (4) */
  comfort: number;
  /** paint colour of canopies, chairs and cabins */
  accent: string;
}

const S = 1.45; // station models are drawn at this scale

export const LIFT_TYPES: Record<LiftTypeId, LiftType> = {
  carpet: {
    id: 'carpet',
    name: 'Conveyor lift',
    short: 'Conveyor',
    blurb: 'A moving belt on the snow: step on, stand still, step off. For nursery slopes and children; short, slow, and nobody falls off it.',
    about:
      'A rubber belt a little over a metre wide, laid on the snow of a gentle slope. It is where people learn: no bar to hold, no chair to catch, and a child can ride it alone. It carries many for its length, but it is slow and short, wants even, gentle ground, and rests in summer.',
    speed: 0.75,
    spacing: 2.4,
    seats: 1,
    surface: true,
    towerSpacing: 60,
    towerHeight: 2,
    maxTowerHeight: 4,
    cableHeight: 1.2,
    clearance: 0.4,
    lineOffset: 0,
    minLength: 30,
    maxLength: 260,
    maxGrade: 0.2,
    maxBends: 0,
    look: 'carpet',
    corridor: 5,
    windLimit: 130,
    family: 'drag',
    down: 0,
    addons: [],
    costStation: 5_000,
    costPerMetre: 240,
    costPerTower: 0,
    runningPerHour: 5,
    staffPerDay: 110,
    comfort: 1,
    accent: '#3fa0c8',
  },
  drag: {
    id: 'drag',
    name: 'Drag lift',
    short: 'T-bar',
    blurb: 'A T-bar pulls two skiers up the snow. Cheap, slow, and it keeps running in wind that stops everything else.',
    about:
      'The oldest and simplest lift: a rope overhead and a bar behind the knees. It suits nursery slopes and short pulls high up, where wind shuts everything else. Riders stay on the snow, so the track has to climb evenly, and nobody rides it down or in summer.',
    speed: 3.2,
    spacing: 19,
    seats: 2,
    surface: true,
    towerSpacing: 62,
    towerHeight: 7,
    maxTowerHeight: 13,
    cableHeight: 3.7 * S,
    clearance: 4.4,
    lineOffset: 2.3,
    minLength: 90,
    maxLength: 1500,
    maxGrade: 0.42,
    maxBends: 0,
    look: 'drag',
    corridor: 9,
    windLimit: 90,
    family: 'drag',
    down: 0,
    addons: [],
    costStation: 9_000,
    costPerMetre: 45,
    costPerTower: 900,
    runningPerHour: 18,
    staffPerDay: 200,
    comfort: -1,
    accent: '#e8c02a',
  },
  chair: {
    id: 'chair',
    name: 'Three-seat chairlift',
    short: 'Chair 3',
    blurb: 'Fixed chairs for three. Affordable and sturdy, but the line runs slowly so people can sit down.',
    about:
      'Its chairs are clamped to the rope for good, so the whole line runs at the pace people can sit down at. A cheap way to open a second face or a quiet corner; too slow for a long climb, where the ride gets cold.',
    speed: 2.5,
    spacing: 16,
    seats: 3,
    surface: false,
    towerSpacing: 120,
    towerHeight: 12,
    maxTowerHeight: 34,
    cableHeight: 6.2 * S,
    clearance: 8,
    lineOffset: 3.1,
    minLength: 160,
    maxLength: 2200,
    maxGrade: 0.7,
    maxBends: 1,
    look: 'chair',
    corridor: 11,
    windLimit: 60,
    family: 'chair',
    down: 0.5,
    addons: [],
    costStation: 45_000,
    costPerMetre: 190,
    costPerTower: 4_000,
    runningPerHour: 50,
    staffPerDay: 500,
    comfort: 0,
    accent: '#b8323a',
  },
  chair4: {
    id: 'chair4',
    name: 'Four-seat express',
    short: 'Chair 4',
    blurb: 'Chairs for four that let go of the cable in the station: twice the line speed, and bubbles or heated seats can be fitted.',
    about:
      'A detachable lift: each chair lets go of the rope in the station, crawls past the platform, then clamps on again and leaves at full speed. The standard lift of a modern resort. Bubbles and heated seats can be fitted later.',
    speed: 5,
    spacing: 30,
    seats: 4,
    surface: false,
    towerSpacing: 125,
    towerHeight: 13,
    maxTowerHeight: 38,
    cableHeight: 6.2 * S,
    clearance: 8.5,
    lineOffset: 3.4,
    minLength: 260,
    maxLength: 3400,
    maxGrade: 0.75,
    maxBends: 2,
    look: 'chair',
    corridor: 12,
    windLimit: 65,
    family: 'chair',
    down: 0.5,
    addons: ['bubble', 'heated'],
    costStation: 120_000,
    costPerMetre: 300,
    costPerTower: 5_000,
    runningPerHour: 110,
    staffPerDay: 900,
    comfort: 2,
    accent: '#ee7f1f',
  },
  chair6: {
    id: 'chair6',
    name: 'Six-seat express',
    short: 'Chair 6',
    blurb: 'The workhorse of a big resort: heavy six-seat chairs, the most people an hour of any chairlift.',
    about:
      'The same detachable technique with six abreast. Built where one lift feeds several runs and a four-seater would have queues all morning.',
    speed: 5,
    spacing: 36,
    seats: 6,
    surface: false,
    towerSpacing: 130,
    towerHeight: 14,
    maxTowerHeight: 42,
    cableHeight: 6.2 * S,
    clearance: 9,
    lineOffset: 4.1,
    minLength: 300,
    maxLength: 3600,
    maxGrade: 0.75,
    maxBends: 2,
    look: 'chair',
    corridor: 13,
    windLimit: 70,
    family: 'chair',
    down: 0.5,
    addons: ['bubble', 'heated'],
    costStation: 160_000,
    costPerMetre: 360,
    costPerTower: 6_000,
    runningPerHour: 140,
    staffPerDay: 1_100,
    comfort: 3,
    accent: '#7a55c7',
  },
  chair8: {
    id: 'chair8',
    name: 'Eight-seat express',
    short: 'Chair 8',
    blurb: 'The newest chairs: eight abreast at a faster line speed. As many people an hour as a big gondola, and they keep their skis on.',
    about:
      'Eight abreast on a faster rope: the biggest chairlift made. It empties a village in the morning for the price of a small gondola. People keep their skis on, so it turns round faster at the top than a cabin lift, but it stops in the same wind as any chair.',
    speed: 5.5,
    spacing: 36,
    seats: 8,
    surface: false,
    towerSpacing: 130,
    towerHeight: 14,
    maxTowerHeight: 44,
    cableHeight: 6.2 * S,
    clearance: 9,
    lineOffset: 5.1,
    minLength: 320,
    maxLength: 3600,
    maxGrade: 0.75,
    maxBends: 2,
    look: 'chair',
    corridor: 15,
    windLimit: 70,
    family: 'chair',
    down: 0.5,
    addons: ['bubble', 'heated'],
    costStation: 235_000,
    costPerMetre: 440,
    costPerTower: 7_500,
    runningPerHour: 185,
    staffPerDay: 1_300,
    comfort: 3,
    accent: '#1f9d8f',
  },
  gondola: {
    id: 'gondola',
    name: 'Gondola',
    short: 'Gondola 8',
    blurb: 'Closed eight-person cabins. Crosses ground with no snow and carries people both ways.',
    about:
      'Cabins on a single rope that both carries and pulls them. People step in with their skis in the rack, sit out of the weather, and ride down as full as up. The lift for a valley floor that goes bare, for beginners and walkers, and for summer.',
    speed: 6,
    spacing: 66,
    seats: 8,
    surface: false,
    towerSpacing: 170,
    towerHeight: 17,
    maxTowerHeight: 52,
    cableHeight: 7.4 * S,
    clearance: 11,
    lineOffset: 3.9,
    minLength: 300,
    maxLength: 5200,
    maxGrade: 0.95,
    maxBends: 3,
    look: 'timber',
    corridor: 13,
    windLimit: 70,
    family: 'cabin',
    down: 1,
    addons: ['heated'],
    costStation: 220_000,
    costPerMetre: 460,
    costPerTower: 9_000,
    runningPerHour: 190,
    staffPerDay: 1_300,
    comfort: 4,
    accent: '#2f7fb8',
  },
  gondola10: {
    id: 'gondola10',
    name: 'Ten-seat gondola',
    short: 'Gondola 10',
    blurb: 'Roomy ten-person cabins with glass all round, out of a glazed station. Faster than the eight-seater and it moves half as many people again.',
    about:
      "Today's single-rope gondola: bigger cabins, a faster rope and a glazed station. On the same line it moves half as many people again as the eight-seater. The usual choice for the main lift out of a village.",
    speed: 7,
    spacing: 60,
    seats: 10,
    surface: false,
    towerSpacing: 180,
    towerHeight: 18,
    maxTowerHeight: 56,
    cableHeight: 7.4 * S,
    clearance: 11.5,
    lineOffset: 4.3,
    minLength: 320,
    maxLength: 6000,
    maxGrade: 0.95,
    maxBends: 3,
    look: 'glass',
    corridor: 14,
    windLimit: 75,
    family: 'cabin',
    down: 1,
    addons: ['heated'],
    costStation: 330_000,
    costPerMetre: 610,
    costPerTower: 11_000,
    runningPerHour: 265,
    staffPerDay: 1_600,
    comfort: 5,
    accent: '#c63d35',
  },
  tricable: {
    id: 'tricable',
    name: '3S gondola',
    short: '3S',
    blurb: 'Thirty-person cabins rolling on two fixed ropes and pulled by a third. It crosses whole valleys on a few very tall towers, runs in wind that stops every other lift, and costs accordingly.',
    about:
      'A 3S has three ropes: the cabins roll on two that are fixed, and a third pulls them. The ropes can hang free for half a kilometre between towers, so the line crosses gorges and whole valleys, and the heavy cabins sit steady in wind up to about 100 km/h. Nothing else carries so many people so high in such weather, and nothing else costs as much.',
    speed: 8,
    spacing: 180,
    seats: 30,
    surface: false,
    towerSpacing: 560,
    towerHeight: 34,
    maxTowerHeight: 90,
    cableHeight: 9.6 * S,
    clearance: 14,
    lineOffset: 6.2,
    minLength: 700,
    maxLength: 8000,
    maxGrade: 1.1,
    maxBends: 1,
    look: 'tricable',
    corridor: 17,
    windLimit: 105,
    family: 'cabin',
    down: 1,
    addons: ['heated'],
    costStation: 1_150_000,
    costPerMetre: 1_500,
    costPerTower: 95_000,
    runningPerHour: 470,
    staffPerDay: 2_400,
    comfort: 5,
    accent: '#f0b323',
  },
};

/**
 * How hard a lift is run. Half and a third are what lift companies do on quiet days: most of the
 * chairs or cabins are left in the shed and the rope is eased a little. The ride takes hardly
 * longer: a lift that crawls is one nobody takes, and one that follows its queue would then never be
 * asked to speed up again. `share` is what it then carries, `cost` what an hour of turning costs,
 * `wear` the share of its upkeep still due, all against full.
 */
export type LiftPace = 'full' | 'half' | 'third';
export const PACE_ORDER: LiftPace[] = ['full', 'half', 'third'];
export const PACES: Record<LiftPace, { name: string; share: number; carriers: number; speed: number; cost: number; wear: number }> = {
  full: { name: 'Full', share: 1, carriers: 1, speed: 1, cost: 1, wear: 1 },
  half: { name: 'Half', share: 1 / 2, carriers: 0.5 / 0.9, speed: 0.9, cost: 0.55, wear: 0.86 },
  third: { name: 'A third', share: 1 / 3, carriers: 1 / 3 / 0.85, speed: 0.85, cost: 0.4, wear: 0.78 },
};

/** People per hour in one direction at a pace. */
export function liftCapacity(t: LiftType, pace: LiftPace = 'full'): number {
  return Math.round((3600 * t.seats * t.speed * PACES[pace].share) / t.spacing);
}

/** How many chairs or cabins hang on a loop of `total` metres each way. */
export function carrierCount(t: LiftType, total: number, pace: LiftPace = 'full'): number {
  const n = ((total * 2) / t.spacing) * PACES[pace].carriers;
  // (at part pace to the nearest whole one: with the few big cabins of a long gondola, rounding down would carry a tenth less than the card says)
  return Math.max(2, pace === 'full' ? Math.floor(n) : Math.round(n));
}

/** How fast the rope moves at a pace, m/s. */
export function ropeSpeed(t: LiftType, pace: LiftPace = 'full'): number {
  return t.speed * PACES[pace].speed;
}

/** Power and wear for an hour of turning, with what is fitted, at a pace. */
export function runningRate(t: LiftType, addons: readonly AddonId[], pace: LiftPace = 'full'): number {
  let rate = t.runningPerHour * PACES[pace].cost;
  for (const a of addons) rate += ADDONS[a].runningPerHour * PACES[pace].carriers;
  return rate;
}

/** The kind's name inside a sentence: "four-seat express", or with its article "an eight-seat express", "a 3S gondola". */
export function liftNoun(t: LiftType, article = false): string {
  const n = t.id === 'tricable' ? '3S gondola' : t.name.toLowerCase();
  return article ? `${/^[aeiou]/.test(n) ? 'an' : 'a'} ${n}` : n;
}

/** Wind at which this lift stops, with what is fitted to it. */
export function windLimitOf(t: LiftType, addons: readonly AddonId[]): number {
  let w = t.windLimit;
  for (const a of addons) w += ADDONS[a].wind;
  return w;
}

/** Riders stay on the snow (a drag lift, a conveyor): nobody rides it down, on foot, or in summer. */
export const onSnow = (type: LiftTypeId): boolean => LIFT_TYPES[type].surface;
