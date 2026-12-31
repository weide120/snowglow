import { TradeEffects, noTrades } from './trades';
import { mulberry32 } from '../core/rng';
import { CLOSE_HOUR, Clock, EVENING_CLOSE, EVENING_OPEN, OPEN_HOUR, SECONDS_PER_HOUR, sunsetHour } from './clock';
import { LiftLine, sampleLiftLine } from './liftLine';
import { LIFT_TYPES, LiftType, carrierCount, ropeSpeed, onSnow } from './liftTypes';
import { BIKE, BOARD_GLIDE, FEET, NetEdge, Network, SKI, Tables, XC, trackLiking, trackSpeed, aheadWith, bikeSpeed, buildNetwork, repaceNetwork, carrying, doorsReached, homeAsItStands, liftNeeds, fit, hikeLiking, hikeSpeed, later, liking, lunchWithRoom, skiSpeed, solveNetwork, tablesOf, timeOf, stretchWorth, trailPace, lookout, sightGain } from './network';

import { BUILDING_TYPES, Building, BusLine, HELICOPTER_AFTER, hasExtra, seatsOf, spendFactor, Lift, PARKING_LOT, PER_CAR, PER_CAR_SHARED, RUN_STEP, Resort, Run, BARE_CM, SNOW_GOOD, SNOW_MIN, SUMMER_FUN, SUNSET_OPEN, TRANSPORT, VIEW_MEAL, WayIn, sectionsRun, terraceSeats, viewBonus, bikeLineOffset, sharedLineOffset } from './resort';
import { VIEW_FINE } from './scenery';
import { SIGHTS, SightSpot, sightFancy, sightSpot } from './sights';
import { PARK_FALLS, SELF_SERVICE, TIMED_SHARE } from './extras';
import { hamletLink } from './village';
import { Aim, LEG, Motive, WishDay, addLeg } from './wishes';

export { SNOW_GOOD, SNOW_MIN };

/**
 * The visitors. Each one arrives in the village, picks lifts and runs that suit how well they
 * ski, queues, rides, skis down by the lie of the ground (gliding where it falls away, poling
 * where it does not), and goes home when the day is done or their patience is.
 */

export const enum GuestState {
  /** standing at a junction, about to choose where to go */
  Decide,
  Walk,
  Queue,
  Ride,
  Ski,
  /** sat in the snow after a fall */
  Down,
  /** nowhere to go for the moment */
  Wait,
  /** at a hut, eating */
  Eat,
  Gone,
  /** at a stop of the ski bus, or on it */
  Bus,
}

/** How a visitor got here: by car, from a bed in the village, by the bus from the valley towns, by train, or with a coach party. */
export type Came = 'car' | 'bed' | 'bus' | 'rail' | 'coach';

/** One ski bus on its line along the valley road. */
export interface SkiBus {
  /** metres along the road */
  s: number;
  /** +1 up the road, -1 back down it */
  dir: number;
  /** seconds it still stands at its stop; 0 on the move */
  dwell: number;
  /** the stop it stands at, or last left */
  stop: number;
  aboard: Guest[];
}

/** `sit` is on a bench, skis off; `inside` is indoors and not drawn. */
export const POSE = { stand: 0, ski: 1, pole: 2, walk: 3, down: 4, sit: 5, inside: 6, bike: 7, stride: 8 } as const;

export const SKILL_NAMES = ['Beginner', 'Intermediate', 'Advanced', 'Expert'];
/** How the visitors divide by ability when the mountain has something for everyone. */
const SKILL_SHARE = [0.2, 0.35, 0.3, 0.15];
/** Hunger is 1 when someone wants lunch; past this they have wanted it for about half an hour. */
const HUNGRY_TOO_LONG = 1.25;
/** Seconds of lift and piste to the nearest table that still count as 'lunch is just ahead'. */
const LUNCH_IN_REACH = 420;
/**
 * How many would come for `km` of piste they like to ski. A first couple of kilometres already
 * draw a crowd; after that a resort grows a little less than in step with its pistes, so that
 * doubling them brings about six tenths more people: enough for a well-placed lift to pay for
 * itself in a few winters, not so much that size alone wins.
 */
/** An evening under floodlights draws this share of what the same runs would draw for a day. */
export const EVENING_SHARE = 0.42;
export function draw(km: number): number {
  return 110 + 385 * (km <= 2 ? Math.sqrt(km) : Math.SQRT2 * Math.pow(km / 2, 0.7));
}
/** In summer the same four stand for strollers, walkers, hikers and mountain goats. */
export const HIKER_NAMES = ['Stroller', 'Walker', 'Hiker', 'Mountaineer'];
const HIKER_SHARE = [0.3, 0.35, 0.25, 0.1];
/** And those who come with a bike, by how hard a trail they ride. */
export const BIKER_NAMES = ['First-timer', 'Trail rider', 'Enduro rider', 'Downhiller'];
const BIKER_SHARE = [0.15, 0.35, 0.33, 0.17];
/** Of those who come for the cross-country track: how many of each fitness; and how long they stay, hours (a morning or an afternoon, not the day). */
const NORDIC_SHARE = [0.3, 0.4, 0.22, 0.08];
const NORDIC_STAY = [1.9, 1.7];

export type ThoughtCode = 'great' | 'easy' | 'hard' | 'queue' | 'flat' | 'track' | 'climb' | 'skate' | 'tbar' | 'crowd' | 'stranded' | 'closed' | 'fall' | 'late' | 'value' | 'dear' | 'hungry' | 'full' | 'meal' | 'pricey' | 'rough' | 'smooth' | 'bumps' | 'cold' | 'powder' | 'slush' | 'thin' | 'wet' | 'lesson' | 'view' | 'murk' | 'deep' | 'nosnow' | 'walk' | 'lights' | 'apres' | 'hurt' | 'patrol' | 'slide' | 'roped' | 'village' | 'buswait' | 'parkfee' | 'ride' | 'park' | 'kids' | 'timed' | 'carry' | 'fun' | 'sunset';

const sum4 = (d: number[]): number => d[0] + d[1] + d[2] + d[3];
/** Things to see where the people on the map move about: round the ice, through the snow garden, out along the bridge. */
/** Of the people who come to ski, the share on a snowboard, by level; and how much a snow park raises it. */
export const BOARD_SHARE = [0.2, 0.3, 0.28, 0.2];
const PARK_DRAWS_BOARDS = 1.25;
/** What a drag lift costs someone on a board when they weigh the lifts against each other, and how a metre of pushing on the level weighs against a run. */
const BOARD_DRAG = 0.45;
const BOARD_FLAT_M = 180;
const BOARD_AHEAD = 0.7;
const MOVING: Partial<Record<string, boolean>> = { rink: true, kinder: true, bridge: true };
/** What a second of walking down a path with the skis on the shoulder takes from someone who came to ski: about six points over ten minutes. */
const CARRY_MOOD = 0.01;
/** How much likelier someone is hurt on a stretch kept open with less snow than the patrol's mark: stones, grass, ice. */
const THIN_FALLS = 3;

const THOUGHT_TEXT: Record<ThoughtCode, (subject: string) => string> = {
  great: (s) => `${s} is a wonderful run`,
  easy: (s) => `${s} is too easy for me`,
  hard: (s) => `${s} was too steep for me`,
  queue: (s) => `The queue for ${s} is too long`,
  flat: (s) => `Too much pushing on the flat on ${s}`,
  track: (s) => `Fresh tracks on ${s}: a fine round on thin skis`,
  climb: (s) => `${s} climbs too hard for cross-country skis`,
  skate: (s) => `One foot out of the binding and pushing: ${s} is too flat for a board`,
  tbar: (s) => `A drag lift is hard work on a board: ${s}`,
  crowd: (s) => `${s} is too crowded`,
  stranded: (s) => `I could not get down from ${s}`,
  closed: (s) => `${s} stopped and left me waiting`,
  fall: (s) => `I fell on ${s}`,
  apres: (s) => `A drink at ${s} to end the day`,
  hurt: (s) => `I was hurt on ${s} and lay in the snow far too long`,
  slide: (s) => `An avalanche came down on ${s} while we were on it`,
  roped: (s) => `${s} was shut for avalanche danger`,
  patrol: (s) => `The ski patrol was with me in minutes on ${s}`,
  late: () => `The lifts closed before I got down`,
  value: (s) => `The ${s || 'lift pass'} is good value`,
  dear: (s) => `The ${s || 'lift pass'} is too expensive`,
  hungry: (s) => (s === 'full' ? `Hungry, and every table was taken` : s ? `Hungry, and nowhere to eat on the way` : `There is nowhere to get something to eat`),
  full: (s) => `${s} was full`,
  meal: (s) => `Lunch at ${s} was just right`,
  pricey: (s) => `${s} charges too much`,
  rough: (s) => `${s} is chopped up and bumpy`,
  smooth: (s) => `${s} is beautifully groomed`,
  bumps: (s) => `Great moguls on ${s}`,
  cold: (s) => `I got frozen on ${s}`,
  powder: (s) => `Fresh powder on ${s}!`,
  slush: (s) => `${s} is slush`,
  thin: (s) => `There are stones showing on ${s}`,
  wet: (s) => `${s || 'Skiing'} in the rain is miserable`,
  lesson: () => `The ski lesson really helped`,
  view: (s) => `What a view from ${s}`,
  murk: (s) => `I could not see a thing on ${s}`,
  deep: (s) => `The snow on ${s} was too deep for me`,
  nosnow: () => `Half the runs were shut for lack of snow`,
  walk: (s) => `The path down ${s} is a lovely walk`,
  lights: () => `Skiing under the floodlights is magic`,
  village: () => `The old village up on the mountain is worth the trip`,
  buswait: () => `The ski bus was a long time coming`,
  parkfee: (s) => `${s} just to park the car`,
  ride: (s) => `${s} is a great trail to ride`,
  park: (s) => `The park on ${s} is worth the trip`,
  kids: (s) => `The little ones want to do ${s} again`,
  timed: (s) => `Raced the clock on ${s}`,
  carry: (s) => `No snow on ${s}: I walked down it with my skis on my shoulder`,
  fun: (s) => `${s} was worth the stop`,
  sunset: (s) => `The sun going down from ${s}: we stayed until it was gone`,
};
/** Which thoughts are complaints. */
const BAD: Record<ThoughtCode, boolean> = { fun: false, sunset: false, great: false, easy: true, hard: true, queue: true, flat: true, track: false, climb: true, skate: true, tbar: true, crowd: true, stranded: true, closed: true, fall: true, late: true, value: false, dear: true, hungry: true, full: true, meal: false, pricey: true, rough: true, smooth: false, bumps: false, cold: true, powder: false, slush: true, thin: true, wet: true, lesson: false, view: false, murk: true, deep: true, nosnow: true, walk: false, lights: false, apres: false, hurt: true, patrol: false, slide: true, roped: true, village: false, buswait: true, parkfee: true, ride: false, park: false, kids: false, timed: false, carry: true };

/**
 * How much a run being new, or skied to death, weighs when choosing where to go next (utility; the
 * choice is a softmax over 0.25). It weighs more for a lift than for the run at one's feet: a ride
 * always loses to skiing now on time alone, and what gets people onto the next lift is that the runs
 * up there are ones they have not had yet.
 */
const FRESH = 0.8;
/**
 * What a queue of `wait` seconds costs in choosing (utility). The first minutes are shrugged off; past four
 * minutes each one weighs more than twice as much, which is what sends people to the lift next door.
 */
const queuePain = (wait: number): number => wait / 1400 + Math.max(0, wait - 240) / 900;
/** With a free table no further than this, someone who finds a terrace full goes on to it and says nothing, s. */
const GO_ON_REACH = 900;
/** People waiting by a lift that stands gather in a round of this radius beside its station, m. */
const WAIT_ROUND = 9;
/** How far to the side of the straight line someone on foot keeps, at most, m. */
const WALK_APART = 1.8;
/** People walking down a meadow (a piste in summer has no path to keep to) spread to this far from its middle, m. */
const MEADOW_APART = 11;
/** So many stretches gone over again, and someone on foot who sees nothing new to walk has had their walk. */
const WALKED_OUT = 3;
/** The same stretch the other way, where it can be taken both ways. */
const backAlong = (net: Network, e: NetEdge): NetEdge | undefined => net.nodes[e.to].out.find((x) => x.run === e.run && x.to === e.from && x.i0 === e.i1 && x.who === e.who);
/** One stretch of a path between two places, whichever way it is walked. */
const stretchOf = (e: NetEdge): number => e.run!.id * 4096 + Math.min(e.i0, e.i1);
const FRESH_LIFT = 2.4;
/** Times down a run in a day until it has nothing new left (a visitor gets four to six descents in). */
const STALE_AFTER = 1.5;

export class Guest {
  id = 0;
  state: GuestState = GuestState.Decide;
  /** 0 beginner .. 3 expert */
  skill = 0;
  /** holds a beginners' ticket: good on the nursery lifts alone */
  nursery = false;
  /** which jacket */
  look = 0;
  x = 0;
  z = 0;
  /** unit heading on the map */
  hx = 0;
  hz = 1;
  speed = 0;
  pose: number = POSE.stand;
  /** roll into the turn, radians */
  lean = 0;
  /** just come onto a run from beside its line: how far off they still are, m, and how much of the way over is done, 0..1 (1: there) */
  offX = 0;
  offZ = 0;
  over = 1;
  /** the same as it is drawn: it follows */
  rl = 0;
  /** the junction the guest is at or heading for */
  node = 0;
  lastNode = -1;
  lastWalk = false;
  /** the stretch of run being skied */
  edge: NetEdge | null = null;
  /** metres along the run from its start */
  s = 0;
  /** where across the run the guest keeps, metres from the centre line */
  lane = 0;
  phase = 0;
  /** the walk in hand: from, to, how far along */
  wx0 = 0;
  wz0 = 0;
  wx1 = 0;
  wz1 = 0;
  wlen = 1;
  /** on foot (in the village) rather than on skis */
  onFoot = false;
  lift: LiftRun | null = null;
  station = 0;
  dest = 0;
  down = false;
  slot = 0;
  carrier = -1;
  /** seconds in the present queue or wait */
  wait = 0;
  timer = 0;
  stuck = 0;
  /** clock time by which the guest wants to be back in the village */
  leaveAt = 0;
  goingHome = false;
  /** 0 miserable .. 100 delighted */
  mood = 60;
  seen = new Set<number>();
  /** metres skied on each run today: the third time down the same piste is not what the first was */
  worn = new Map<number, number>();
  /** remarks already made today, so each is counted once */
  said = new Set<string>();
  /** seconds spent poling on the stretch in hand */
  poled = 0;
  rides = 0;
  runs = 0;
  /** the run last skied, so that a run of several stretches counts once */
  lastRun = -1;
  arrived = 0;
  queued = 0;
  thought = '';
  /** 0 fed .. 1 wants lunch now; past that it spoils the day */
  hunger = 0;
  /** wanted to eat somewhere and found it full */
  turnedAway = false;
  /** the full places they have gone on from today */
  passedFull = 0;
  /** the last place they found full, so that it is counted once */
  passedAt = -1;
  /** has already complained of being hungry since the last meal */
  hungrySaid = false;
  /** euros left to spend on the mountain */
  budget = 30;
  /** the most they would have paid for today's pass */
  limit = 0;
  /** had a ski lesson this morning */
  lesson = false;
  /** has had a drink at a bar today, or walked past one */
  drank = false;
  /** has had the chance of a last stop in the village on the way out */
  strolled = false;
  /** came with a mind to see the village on the mountain, and whether they have by now */
  curious = false;
  sawVillage = false;
  /** hurt and lying in the snow: minutes the patrol takes, and whether they come from a rescue station */
  hurtFor = 0;
  hurtStation = false;
  /** came for the evening, to ski under the floodlights */
  evening = false;
  /** the way in they arrived by and go home by: its place among the network's ways in, and the car park's number (-1 the village) */
  gate = 0;
  gateId = -1;
  came: Came = 'car';
  /** the ski bus: the stops they board at and get off at, the bus they are on (-1 while they wait) */
  busFrom = -1;
  busTo = -1;
  bus = -1;
  /** walking to the stop */
  toBus = false;
  /** has just got off the ski bus, and will not get straight back on */
  rodeBus = false;
  /** back at the way in, the last steps to the car are done */
  atCar = false;
  /** summer: came with a bike, and keeps to the bike trails */
  bike = false;
  /** came to ski, on a snowboard: no poles, so a level stretch is pushed along with one foot out, and a drag lift is a struggle; at home in a park and in deep snow */
  board = false;
  /** what they came to do: `SKI`, `FEET` (a walker), `BIKE`, or `XC` (the cross-country track) */
  kind = SKI;
  /** has said what they think of carrying the skis */
  carriedSaid = false;
  /** means to pull up where the stretch they are on ends: by a hut's door, or where runs part or meet; and on which side of the piste */
  pause = false;
  pauseSide = 0;
  /** the last place they pulled up at: nobody stops twice running at the same spot */
  lastStop = -1;
  /** summer: the views at the ends of trails they have walked out to today, by place */
  looked = new Set<number>();
  /** on foot: the stretches of path walked today (see `stretchOf`), and how often they went over one of them again */
  trod = new Set<number>();
  again = 0;
  /** a path too long for the time they have is walked part of the way and back: which, and after how many metres they turn */
  turnOn: NetEdge | null = null;
  turnAt = 0;
  /** the lifts ridden since the last place they were making for (see `LEG` in wishes.ts), and what they got on the last of them for */
  legs: number[] = [];
  motive = Motive.Ski;
  /** the run skied after the last ride, on the way to what they rode up for, and when: if they never get there, that run is where the rides took them */
  passed: Aim | null = null;
  passedWhen = 0;
  passedLegs = 0;
  /** metres on foot since they last got on a lift; and what that was, and whether they joined part-way down, at the run they passed */
  afoot = 0;
  passedFoot = 0;
  passedPart = false;
  /** seconds it still was to the table or the village they were riding for, when they last got on a lift */
  errandLeft = 0;
  /** the wait they reckoned with when they set off for the lift they are making for, and how often they have thought again at the sight of a queue since they last rode */
  planWait = 0;
  rethought = 0;
  /** 0 warm .. 1 frozen through */
  cold = 0;
  /** the thing to see or do they are at (a rink, a platform, a bridge), and the ones they have been to today */
  at: Building | null = null;
  been: Set<number> | null = null;
  /** how high they stand, where it is not the ground (a deck, the ice): metres above the sea; NaN on the ground */
  deck = NaN;
  /** on foot: came up for what there is to see and a table with a view, not for the paths */
  gazer = false;
  /** how many things to see they mean to take in, and how many they have */
  want = 1;
  sights = 0;
  /** sitting on at the table until the sun is down; or on the way to a table to do so */
  staying = false;
  forSunset = false;
  /** where they are eating */
  hut: Building | null = null;
  /** set down by a lift that was rebuilt or removed: needs a junction again */
  lost = false;
  /** the steps still to take to what the guest chose to do next, last first */
  path: NetEdge[] = [];
  /** drawn position, eased toward the true one */
  rx = 0;
  ry = 0;
  rz = 0;
  rh = 0;
}

/** One lift at work: where its carriers are, who sits on each, and who is waiting. */
export class LiftRun {
  lift: Lift;
  type: LiftType;
  line: LiftLine;
  sig: string;
  /** carriers on the loop, and the distance between them */
  n: number;
  sp: number;
  total: number;
  /** metres the rope has moved */
  travel = 0;
  /** 1 at full speed, 0 stopped */
  pace = 0;
  aboard: Guest[][];
  qUp: Guest[][];
  qDown: Guest[][];
  /** people on the line now */
  riders = 0;
  ridesToday = 0;
  /** of those, the rides down */
  downToday = 0;
  /** typical wait of those who boarded lately, seconds */
  waitNow = 0;
  waitSum = 0;
  waitN = 0;
  /** seconds since it last stood still for wind or by the switch */
  stopped = 0;
  /** the same for each stretch from station to station, on a lift that runs in parts */
  secStopped: number[] = [];
  /** how fast its riders get cold, per second: set from the weather, the wind on the line and what is fitted */
  chill = 0;
  /** carries people down as well as up: every lift but a drag lift */
  down = false;
  /** how many may sit in a chair or cabin on the way down */
  seatsDown = 0;
  /** it leads to a floodlit run, so it turns in the evening */
  evening = false;
  /** per station: which side of the line people queue on (+1 or -1), and which side they leave by */
  qSide: number[];
  xSide: number[];

  constructor(lift: Lift, sig: string) {
    this.lift = lift;
    this.sig = sig;
    this.type = LIFT_TYPES[lift.type];
    this.line = sampleLiftLine(lift);
    this.total = this.line.total;
    this.n = carrierCount(this.type, this.total, lift.paceNow);
    this.secStopped = lift.sections.map(() => 0);
    this.sp = (this.total * 2) / this.n;
    this.travel = (lift.id * 17) % this.type.spacing;
    this.aboard = Array.from({ length: this.n }, () => []);
    this.qUp = lift.stations.map(() => []);
    this.qDown = lift.stations.map(() => []);
    this.qSide = lift.stations.map(() => 1);
    this.xSide = lift.stations.map(() => -1);
  }

  /** Chairs or cabins were taken off the line or put back: the people riding keep their place on the rope. */
  refit(): void {
    const n = carrierCount(this.type, this.total, this.lift.paceNow);
    if (n === this.n) return;
    const sp = (this.total * 2) / n;
    const aboard: Guest[][] = Array.from({ length: n }, () => []);
    for (let k = 0; k < this.n; k++) {
      // onto the one just behind, so that nobody is carried past where they wanted to get off
      const to = Math.floor((k * this.sp) / sp + 1e-6) % n;
      for (const g of this.aboard[k]) {
        g.carrier = to;
        aboard[to].push(g);
      }
    }
    this.n = n;
    this.sp = sp;
    this.aboard = aboard;
  }

  /** The way the line runs at a station, as people facing up the lift see it. */
  axis(station: number): { ux: number; uz: number } {
    const st = this.lift.stations[station];
    const last = this.lift.stations.length - 1;
    return station === last ? { ux: st.inx, uz: st.inz } : { ux: st.outx, uz: st.outz };
  }

  /** How far from the line the station building reaches, plus a step. */
  get clear(): number {
    const t = this.lift.type;
    return t === 'carpet' ? 2 : t === 'drag' ? 3.4 : this.type.look === 'tricable' ? 20.5 : this.type.family === 'cabin' ? 15.5 : 14.4;
  }

  /** How fast the rope moves at the pace the lift is run at, m/s. */
  get speed(): number {
    return ropeSpeed(this.type, this.lift.paceNow);
  }

  /** People carried per second when every seat is taken. */
  get flow(): number {
    return (this.type.seats * this.speed) / this.sp;
  }

  /** Do the stretches between two stations all run? */
  runs(s0: number, s1: number): boolean {
    return sectionsRun(this.lift, s0, s1);
  }

  /** How long the way between two stations has been blocked by a stretch standing still, s. */
  blocked(s0: number, s1: number): number {
    let t = 0;
    for (let i = Math.min(s0, s1); i < Math.max(s0, s1); i++) t = Math.max(t, this.secStopped[i] ?? 0);
    return Math.max(t, this.stopped);
  }

  get queued(): number {
    let q = 0;
    for (const a of this.qUp) q += a.length;
    for (const a of this.qDown) q += a.length;
    return q;
  }
  get seatsUp(): number {
    return (this.n / 2) * this.type.seats;
  }
  /**
   * How full the busier side of the line is, 0 to 1: those riding up against the seats going up,
   * those riding down against the seats they may take. (On a summer day as many ride down as up:
   * counted together against one side's seats, a line half empty both ways would look full.)
   */
  get busiest(): number {
    let up = 0;
    let down = 0;
    for (const ab of this.aboard) for (const g of ab) g.down ? down++ : up++;
    const side = this.n / 2;
    return Math.max(up / Math.max(1, side * this.type.seats), this.down ? down / Math.max(1, side * Math.max(1, this.seatsDown)) : 0);
  }
  /** per station: people on their way to its queue who have not got there yet, going up and going down */
  coming: number[] = [];
  comingDown: number[] = [];
  /** Seconds someone who set off for a station's queue now would stand in it: those in it, and those already on their way to it. */
  waitFor(station: number, down: boolean): number {
    return down ? (this.qDown[station].length + (this.comingDown[station] ?? 0)) / (this.flow * Math.max(0.1, this.seatsDown / this.type.seats)) : (this.qUp[station].length + (this.coming[station] ?? 0)) / this.flow;
  }
  /** Seconds the queue at a station takes as it stands, for someone at its end who can see it. */
  waitSeen(station: number, down: boolean): number {
    return down ? this.qDown[station].length / (this.flow * Math.max(0.1, this.seatsDown / this.type.seats)) : this.qUp[station].length / this.flow;
  }
}

export interface DayStats {
  day: number;
  visitors: number;
  /** mean mood of those who left, 0..100 */
  mood: number;
  rides: number;
  rescued: number;
  /** people hurt and taken off the mountain */
  hurt?: number;
  peak: number;
  /** day visitors who came by car */
  cars?: number;
  /** people who found every car park full and drove on, and the hour the last place went */
  turned?: number;
  fullAt?: number;
  /** of the visitors, those who came to ski */
  skiers?: number;
}

export interface Thought {
  code: ThoughtCode;
  subject: string;
  text: string;
  bad: boolean;
  count: number;
}

const TRAFFIC_CELL = 16;

/** How much less a skier likes riding a chairlift down than anything else on offer. */
const CHAIR_DOWN_RELUCTANCE = 0.7;

/** How many stand abreast in a lift's queue: as many as a chair seats, two at a drag lift, five at a cabin's doors. */
export const queueLanes = (type: Lift['type']): number => {
  const t = LIFT_TYPES[type];
  return t.family === 'cabin' ? 5 : Math.max(2, Math.min(8, t.seats));
};
/** rows in one pen of a queue, and how many pens are drawn side by side before the rest stand in a crowd at the back */
const QUEUE_ROWS = 28;
const QUEUE_PENS = 5;

const sigOf = (l: Lift): string => {
  let s = l.type as string;
  for (const p of l.stations) s += `|${p.x.toFixed(1)},${p.y.toFixed(1)},${p.z.toFixed(1)}`;
  s += `|${l.towers.length}`;
  return s;
};

export class People {
  readonly guests: Guest[] = [];
  net!: Network;
  readonly lifts = new Map<number, LiftRun>();
  /** seconds of skiing per 16 m cell: where people ski */
  readonly traffic: Float32Array;
  readonly trafficN: number;
  trafficPeak = 1;
  /** how the resort is spoken of, from the mood of those who went home: 0..100 */
  rating = 62;
  /** today so far */
  today: DayStats = { day: 1, visitors: 0, mood: 0, rides: 0, rescued: 0, peak: 0 };
  history: DayStats[] = [];
  /** runs: skiers on them now, and since morning */
  readonly runNow = new Map<number, number>();
  readonly runToday = new Map<number, number>();
  /** what a full day would bring per ability, as the resort stands */
  demand = [0, 0, 0, 0];
  /** what the trades in the old houses do for the resort (set by the session when one opens or shuts) */
  trade: TradeEffects = noTrades();
  /** multiplies arrivals: price, weather, weekends, marketing (set from outside) */
  pull = 1;
  /** the same for those who come without skis: by their own ticket's price, and the time of year */
  walkPull = 1;
  /**
   * Set by the management side. Those who hold a season or a locals' pass and come today: how
   * many more arrive for it, and how many of all who arrive pay nothing at the till. And what the
   * afternoon ticket does to when people come: the morning's share and the afternoon's.
   */
  regulars = 0;
  passFree = 0;
  early = 1;
  late = 1;
  /**
   * The owner's tickets, set from the management side: how many come for the evening by what it costs; how many
   * more beginners a ticket for the nursery lifts brings, and how many of the beginners buy it; of those who
   * arrive, the share who bought ahead.
   */
  eveningPull = 1;
  beginnerDraw = 0;
  beginnerTake = 0;
  aheadShare = 0;
  /** what would bring people has changed (a ticket): to be measured afresh at the next step */
  demandStale = false;
  /** set from outside when a lift starts or stops: which huts can be got to is looked at again */
  doorsStale = false;
  /** per way in: is a nursery lift (a carpet or a drag lift) a walk from it, so that a ticket for those alone makes sense there */
  nurseryGate: boolean[] = [];
  /** someone with a beginners' ticket wants further up: the full pass is bought for the difference */
  onUpgrade?: (g: Guest) => void;
  /** night skiing is on: only floodlit runs are open, and only the lifts that lead to them turn */
  evening = false;
  /** what an evening would bring per ability, from the floodlit runs alone */
  eveningDemand = [0, 0, 0, 0];
  /** of those who slept in the resort's beds, how many come out again after supper (set from outside) */
  eveningLodgers = 0;
  /** how many came this evening */
  eveningVisitors = 0;
  /** people who slept in the resort's beds: they are on the snow first thing, whatever the weather */
  overnight = 0;
  /** how many day visitors can leave a car: beyond that they turn round (set from outside) */
  parking = Infinity;
  /** what the parking fee does to those who would drive up: 1 with none (set from outside) */
  carPull = 1;
  /** visitors a whole day would bring without a car of their own: by the bus from the valley towns, by train, with a coach party (set from outside) */
  carFree = { bus: 0, rail: 0, coach: 0 };
  /** the ways in as the network has them, in the same order */
  ways: WayIn[] = [];
  /** per way in, per ability: how much lies ahead of someone who starts there; 0 where they could do nothing */
  gatePull: number[][] = [[0, 0, 0, 0]];
  /** per way in: day visitors who left a car there today, and everyone who arrived by it */
  gateCars: number[] = [0];
  gateCame: number[] = [0];
  gateCarsYesterday: number[] = [0];
  gateCameYesterday: number[] = [0];
  /** how well the lifts serve the way up to the village on the mountain: scales how many come meaning to see it */
  private squareLink = 1;
  /** the ski bus: its line, the buses on it, and who waits at each stop */
  busLine: BusLine | null = null;
  buses: SkiBus[] = [];
  private busQueue: Guest[][] = [];
  private busSig = '';
  /** rides on the ski bus today; and how many of those riders had stood at the stop for more than seven minutes */
  busRides = 0;
  busRidesYesterday = 0;
  busWaitedLong = 0;
  /** day visitors whose cars went to the rented field down the valley today */
  fieldCars = 0;
  /** how many have looked round the village on the mountain today */
  sawToday = 0;
  sawYesterday = 0;
  /** summer: how many would come with a bike, by how hard a trail they ride; and how much each way in offers them */
  bikeDemand = [0, 0, 0, 0];
  private bikePull: number[][] = [];
  /** those who would come for the cross-country tracks, by fitness; and what each way in has of them */
  xcDemand = [0, 0, 0, 0];
  private xcPull: number[][] = [];
  /** how many would come to walk, by how fit they are; and how much each way in offers them */
  footDemand = [0, 0, 0, 0];
  private footGate: number[][] = [];
  /** who came with a bike today, and how many times someone stood at the end of a trail to look at the view */
  bikersToday = 0;
  bikersYesterday = 0;
  /** who came for the cross-country track: today so far, and yesterday */
  nordicToday = 0;
  nordicYesterday = 0;
  /** of those who came to ski, how many on a snowboard: today so far, and yesterday */
  boardersToday = 0;
  boardersYesterday = 0;
  lookedToday = 0;
  lookedYesterday = 0;
  /** winter: how many times a skier pulled up at a hut's door or where runs part, today */
  pausedToday = 0;
  /** where people were making for, today and yesterday: what each lift's riders went on to, and what each place cost to reach */
  wishToday = new WishDay();
  wishYesterday = new WishDay();
  /** The journeys to go by: today's once enough have been made to say anything, yesterday's until then. */
  get wishes(): { day: WishDay; when: 'today' | 'yesterday' } {
    return this.wishToday.journeys >= 60 || this.wishToday.journeys >= this.wishYesterday.journeys ? { day: this.wishToday, when: 'today' } : { day: this.wishYesterday, when: 'yesterday' };
  }
  /** Someone has got to what they were making for: the lifts they rode on the way are counted toward it. */
  private reached(g: Guest, aim: Aim, part = false): void {
    this.wishToday.arrive(aim);
    this.wishToday.journey(aim, g.legs, this.clock.time, g.id, g.afoot, part);
    g.legs.length = 0;
    g.passed = null;
  }
  /** Someone sets off down a run (or along a path) they were not on before; `part`: they come onto it part-way down. */
  private onto(g: Guest, run: Run, part = false): void {
    const aim = this.runAim(run);
    if (!g.legs.length) {
      this.wishToday.arrive(aim);
      return;
    }
    // a walker on a path with a view at its end they have not stood at yet is on the way to the view
    const view = !!this.vistas.get(run.id)?.some((n) => !g.looked.has(n));
    if (g.motive === Motive.Ski && !view) {
      this.reached(g, aim, part);
      return;
    }
    // rode up for something else (a table, the village, a view): this run is on the way there
    this.wishToday.arrive(aim);
    const legs = g.legs.length / LEG;
    if (!g.passed || g.passedLegs !== legs) {
      g.passed = aim;
      g.passedWhen = this.clock.time;
      g.passedLegs = legs;
      g.passedFoot = g.afoot;
      g.passedPart = part;
    }
  }
  /** Someone is about to get on a lift, and what for; `left`: how far off the table or the village they ride for still is, seconds. */
  private heading(g: Guest, motive: Motive, left = 0): void {
    // rode up for one thing, skied a run, and is now off after another, or no nearer to it than when they last
    // got on a lift (the hut was full, and they are on their way round again): that run was where the ride took them
    if (g.legs.length && g.passed && (motive !== g.motive || motive === Motive.Ski || left >= g.errandLeft - 1)) this.settle(g);
    g.motive = motive;
    g.errandLeft = left;
  }
  /** What they rode up for was never reached: the run they skied on the way gets the ride. */
  private settle(g: Guest): void {
    if (g.passed) {
      // (a ride taken since that run is not part of the way to it: it stays in hand)
      const n = Math.min(g.legs.length, g.passedLegs * LEG);
      this.wishToday.journey(g.passed, g.legs.slice(0, n), g.passedWhen, g.id, g.passedFoot, g.passedPart);
      g.legs.splice(0, n);
    } else g.legs.length = 0;
    g.passed = null;
  }
  /** per run, the places at its ends where a view opens (summer) */
  private vistas = new Map<number, number[]>();
  private runAim(run: Run): Aim {
    // (the line on the map ends a third of the way down a piste, half-way along a path: where runs that start together have parted)
    const i = Math.min(run.count - 1, Math.floor(run.count * (run.trail ? 0.5 : 0.3)));
    return { key: `run:${run.id}`, kind: run.trail ? 'trail' : 'run', name: run.name, x: run.line[i * 3], z: run.line[i * 3 + 2] };
  }
  /** per place: 2 by a hut's door, 1 where one run carries on into another or two part or meet; 0 nowhere to stop */
  private pauseNode = new Uint8Array(0);
  /** hooks for the money side: a guest arrives, leaves, is fetched by the patrol, sits down to eat */
  onArrive: ((g: Guest) => void) | null = null;
  onLeave: ((g: Guest) => void) | null = null;
  onRescue: ((g: Guest) => void) | null = null;
  /** how accident-prone the visitors are: 1 as in the game; the checks raise it to see enough of them */
  accidents = 1;
  /** someone hurt was reached after `minutes`; `slow` means it took a helicopter; `where` is the run */
  onHurt: ((g: Guest, minutes: number, slow: boolean, where: string) => void) | null = null;
  /** someone paid to race the clock on a course */
  onTimed: ((g: Guest, run: Run) => void) | null = null;
  /** returns what the meal cost the guest */
  onMeal: ((g: Guest, b: Building) => number) | null = null;
  /** who is at each thing to see or do now, and how many have been in today: nobody is counted who did not walk up to it */
  readonly visiting = new Map<number, number>();
  readonly visitedToday = new Map<number, number>();
  private spots = new Map<number, (Guest | null)[]>();
  /** set from outside: is this building's time of year here? */
  inSeason: (b: Building) => boolean = () => true;
  /** set from outside: someone pays at the till of a thing to see or do; returns what they paid */
  onVisit: ((g: Guest, b: Building) => number) | null = null;
  /** who sits on at each table for the sunset now; and, set from outside, supper for one of them when the sun is down (`fine`: there was a sunset to see) */
  readonly sitting = new Map<number, number>();
  onSupper: ((g: Guest, b: Building, fine: boolean) => void) | null = null;
  /** set from outside: how clear the sky was as the sun went down today, 0..1 (-1 until it has) */
  sunsetSky = -1;
  /** of those who come on foot, the share who come for what there is to see and not for the paths */
  gazers = 0;
  /** people on foot who looked round the village on the mountain, today and yesterday */
  sawOnFoot = 0;
  sawOnFootYesterday = 0;
  private static readonly SPOT: SightSpot = { x: 0, z: 0, y: NaN, hx: 0, hz: 1, pose: 'stand' };
  /** people eating at each hut now */
  readonly eating = new Map<number, number>();
  /** people on their way to a table at each place, who will want a seat when they get there */
  private bound = new Map<number, number>();
  /** how many found each place full today and went on to another */
  readonly wentOn = new Map<number, number>();
  /** the shortest queue among the lifts at, or a short walk from, each junction, s; Infinity where there is none */
  private waitAt = new Float32Array(0);
  /** the same, counting a station a short walk away */
  private near = new Float32Array(0);
  /** the way to lunch counting only places with a table free; null while nothing is full */
  private lunchFree: Record<number, Float32Array[]> = {};
  private lunchFull = false;
  private lunchKnown = false;
  /** is the step being taken the one the picture will show? Which way a skier faces is worked out only then. */
  private seen = true;
  /** the rides that are not carrying, as last looked (every twenty seconds); empty while every lift carries */
  private standing = '';
  /** the way home without those rides, by kind, way in and level; worked out when someone needs it */
  private homeNow = new Map<number, Float32Array>();
  private homeThen = new Map<number, Float32Array>();
  private crowdAt = 0;
  /** what lies ahead of every place with the queues as they stand now (per level of skier; and for those on bikes), and the refreshes until it is next worked out */
  private ahead: Float32Array[] = [];
  private aheadBike: Float32Array[] = [];
  private aheadFoot: Float32Array[] = [];
  private aheadIn = 0;
  /** per level of skier, per place: the best way on from it as the queues stand */
  private aheadVia: (NetEdge | null)[][] = [];
  /** who has which place at each hut */
  private seats = new Map<number, (Guest | null)[]>();
  /**
   * The day as people feel it, set by the weather: rain 0..1 and the altitude it reaches up to,
   * how cold a day it is 0..1, sunshine 0..1, and how poor the visibility is 0..1.
   */
  conditions = { rain: 0, rainTo: 0, cold: 0, sunny: 0, murk: 0, clear: 0 };

  private readonly resort: Resort;
  private readonly clock: Clock;
  private readonly rnd: () => number;
  private nextId = 1;
  private pending = 0;
  private pendBed = 0;
  private pendFree = [0, 0, 0];
  private moodSum = 0;
  private moodN = 0;
  private statsAt = 0;
  private thoughts = new Map<string, number>();
  private half: number;

  constructor(resort: Resort, clock: Clock, seed = 1) {
    this.resort = resort;
    this.clock = clock;
    this.rnd = mulberry32(seed * 7919 + 13);
    this.half = resort.world.size / 2;
    this.trafficN = Math.ceil(resort.world.size / TRAFFIC_CELL);
    this.traffic = new Float32Array(this.trafficN * this.trafficN);
    this.rebuild();
  }

  /** Lifts take people up between these hours. */
  get liftsOpen(): boolean {
    const h = this.clock.hour;
    return (h >= OPEN_HOUR - 0.3 && h < CLOSE_HOUR) || (this.evening && h >= EVENING_OPEN - 0.15 && h < EVENING_CLOSE);
  }

  /** Visitors expected for an evening under the lights as things stand: fewer than by day, and they stay a couple of hours. */
  get eveningExpected(): number {
    const d = this.eveningDemand;
    return (d[0] + d[1] + d[2] + d[3]) * EVENING_SHARE * this.repute * this.pull * this.eveningPull;
  }

  /**
   * Night skiing begins or ends. When it begins, everything that is not floodlit is roped off,
   * the lifts that lead nowhere lit stand still, and anyone still out from the day is seen home.
   */
  setEvening(on: boolean): void {
    if (on === this.evening) return;
    this.evening = on;
    if (on) {
      this.eveningVisitors = 0;
      for (const g of this.guests) {
        if (g.state === GuestState.Gone) continue;
        this.unhook(g);
        this.depart(g);
      }
    }
    if (this.snowAt) this.applySnow(this.snowAt, true);
  }

  /** Which lifts are worth running tonight: those whose top is by a lit run, and those that lead to such a lift. */
  private markEveningLifts(): void {
    const net = this.net;
    for (const lr of this.lifts.values()) lr.evening = false;
    /** an open run leaves this node, or one a short walk from it */
    const litFrom = (n: number): boolean => {
      for (const e of net.nodes[n].out) {
        if (e.kind === 'run' && !e.shut) return true;
        if (e.kind === 'walk' && net.nodes[e.to].out.some((x) => x.kind === 'run' && !x.shut)) return true;
      }
      return false;
    };
    /** a lift that turns tonight can be boarded here, or a short walk from here */
    const feeds = (n: number): boolean => {
      for (const e of net.nodes[n].out) {
        if (e.kind === 'lift' && e.s1 > e.s0 && this.lifts.get(e.lift!.id)?.evening) return true;
        if (e.kind === 'walk' && net.nodes[e.to].out.some((x) => x.kind === 'lift' && x.s1 > x.s0 && this.lifts.get(x.lift!.id)?.evening)) return true;
      }
      return false;
    };
    for (let pass = 0; pass < 4; pass++) {
      let more = false;
      for (const e of net.edges) {
        if (e.kind !== 'lift' || e.s1 < e.s0) continue;
        const lr = this.lifts.get(e.lift!.id);
        if (!lr || lr.evening) continue;
        if (litFrom(e.to) || (pass > 0 && feeds(e.to))) {
          lr.evening = true;
          more = true;
        }
      }
      if (!more && pass > 0) break;
    }
  }

  /** How much skiing (or, in summer, walking) there is to be had from the village, summed over the four kinds of visitor: 0 when nobody could do anything. */
  get offer(): number {
    return sum4(this.demand) + sum4(this.footDemand) + sum4(this.bikeDemand) + sum4(this.xcDemand);
  }

  /** Visitors expected over a whole day as things stand. */
  get expected(): number {
    return this.expectedSki + this.expectedWalk;
  }
  /** Of those: the ones who come to ski, and the ones who come to walk or to ride a bike. */
  get expectedSki(): number {
    return sum4(this.demand) * this.repute * this.pull + this.regulars;
  }
  get expectedWalk(): number {
    return (sum4(this.footDemand) + sum4(this.bikeDemand)) * this.repute * this.walkPull + this.expectedNordic;
  }
  /** And of those: the ones who come for the cross-country track (they buy the track pass, whatever a lift ticket costs). */
  get expectedNordic(): number {
    return sum4(this.xcDemand) * this.repute;
  }
  /** Does anything lie ahead of this way in, for anyone? */
  gateLeads(gi: number): boolean {
    return [this.gatePull, this.footGate, this.bikePull, this.xcPull].some((p) => p[gi]?.some((v) => v > 0));
  }
  /** Those who would think of coming on an ordinary day at a fair price, whatever today is like: the pool a season pass is sold to. */
  get catchment(): number {
    return (this.demand[0] + this.demand[1] + this.demand[2] + this.demand[3]) * this.repute;
  }
  /** How word of mouth scales arrivals: 0.45 for a resort people warn each other about, 1.5 for a loved one. */
  get repute(): number {
    const t = Math.min(1, Math.max(0, (this.rating - 30) / 55));
    return 0.45 + 1.05 * t * t * (3 - 2 * t);
  }

  // ---------------------------------------------------------------------------------------
  // the network changed

  /** Which huts and bars can be got to as the lifts and runs stand: told to the resort, where the owner's rule may let the others stand shut. */
  private doors(): void {
    const d = doorsReached(this.net);
    this.resort.setReached(d.reached, d.known);
  }

  /**
   * A lift is run at another pace (its queue asked for it, or the owner did). The network stands as it
   * stood: only the rides' times and the carriers on the rope change, so nobody is put back on it and
   * nobody has to think again; what was reckoned from the old times is reckoned anew.
   */
  repace(): void {
    repaceNetwork(this.net);
    for (const lr of this.lifts.values()) lr.refit();
    this.aheadIn = 0;
    this.lunchKnown = false;
    this.homeNow.clear();
    this.homeThen.clear();
    this.measureDemand(this.evening ? this.eveningDemand : this.demand);
  }

  /** Runs or lifts were built, moved or removed: redraw the network and put everyone back on it. */
  rebuild(): void {
    const old = this.net;
    this.net = buildNetwork(this.resort);
    // a lift nothing leads on from today, for anyone it carries, stands by
    this.resort.setNeeded(liftNeeds(this.net));
    this.doors();
    this.snowKnown = false;
    // what was known of the crowds was by the old junctions
    this.lunchKnown = false;
    this.lunchFree = {};
    this.standing = '';
    this.homeNow.clear();
    this.homeThen.clear();
    this.waitAt = new Float32Array(0);
    this.near = new Float32Array(0);
    this.crowdAt = 0;
    this.ahead = [];
    this.aheadBike = [];
    this.aheadFoot = [];
    this.aheadVia = [];
    this.aheadIn = 0;
    this.above = [[], [], [], []];
    const net = this.net;
    this.vistas.clear();
    for (const e of net.edges) {
      if (e.kind !== 'run' || !e.run || !(e.vista > 0)) continue;
      const at = this.vistas.get(e.run.id);
      if (!at) this.vistas.set(e.run.id, [e.to]);
      else if (!at.includes(e.to)) at.push(e.to);
    }
    // where people pull up: by a hut's door, and where one run carries on into another, or two part or meet
    const pn = new Uint8Array(net.nodes.length);
    const into = net.nodes.map(() => new Set<number>());
    for (const e of net.edges) if (e.kind === 'run') into[e.to].add(e.run!.id);
    for (const nd of net.nodes) {
      const leave = new Set<number>();
      let hut = false;
      for (const o of nd.out) {
        if (o.kind === 'run') leave.add(o.run!.id);
        else if (o.kind === 'walk' && net.nodes[o.to].kind === 'hut' && o.length < 120) hut = true;
      }
      let fork = leave.size >= 2 || (into[nd.id].size >= 2 && leave.size >= 1);
      for (const id of leave) if (into[nd.id].size && !into[nd.id].has(id)) fork = true;
      pn[nd.id] = hut && (leave.size || into[nd.id].size) ? 2 : fork ? 1 : 0;
    }
    this.pauseNode = pn;
    this.ways = this.resort.waysIn();
    // each visitor's way in, by the car park's number: one that is gone leaves them the village
    const was = this.gateCars.map((n, gi) => ({ id: old?.gates[gi]?.id ?? -1, cars: n, came: this.gateCame[gi] ?? 0 }));
    this.gateCars = net.gates.map((g) => was.find((o) => o.id === g.id)?.cars ?? 0);
    this.gateCame = net.gates.map((g) => was.find((o) => o.id === g.id)?.came ?? 0);
    for (const g of this.guests) {
      const gi = net.gates.findIndex((x) => x.id === g.gateId);
      g.gate = Math.max(0, gi);
      g.gateId = net.gates[g.gate].id;
    }
    const alive = new Set<number>();
    for (const L of this.resort.lifts) {
      alive.add(L.id);
      const sig = sigOf(L);
      const lr = this.lifts.get(L.id);
      if (lr && lr.sig === sig) {
        lr.lift = L;
        lr.refit();
        continue;
      }
      if (lr) this.dump(lr);
      this.lifts.set(L.id, new LiftRun(L, sig));
    }
    for (const [id, lr] of this.lifts) {
      if (alive.has(id)) continue;
      this.dump(lr);
      this.lifts.delete(id);
    }
    for (const g of this.guests) {
      if (g.lost) {
        g.lost = false;
        g.node = this.nearestNode(g.x, g.z);
      } else if (old) {
        const o = old.nodes[g.node];
        g.node = o ? this.nearestNode(o.x, o.z) : net.village;
      }
      g.lastNode = -1;
      g.path.length = 0;
      if (g.state === GuestState.Ski || g.state === GuestState.Down) {
        const run = g.edge?.run;
        let found: NetEdge | null = null;
        if (run) {
          for (const e of net.edges) {
            if (e.kind === 'run' && e.run!.id === run.id && e.back === g.edge!.back && e.who === g.edge!.who && g.s >= Math.min(e.i0, e.i1) * RUN_STEP - 0.01 && g.s < Math.max(e.i0, e.i1) * RUN_STEP + (e.back ? 0.01 : 0)) {
              found = e;
              break;
            }
          }
        }
        if (found) {
          g.edge = found;
          g.node = found.to;
        } else {
          g.edge = null;
          g.state = GuestState.Decide;
          g.node = this.nearestNode(g.x, g.z);
        }
      } else if (g.state === GuestState.Walk) {
        g.node = this.nearestNode(g.wx1, g.wz1);
      } else if (g.state === GuestState.Eat && g.at && g.at.open && this.resort.buildings.includes(g.at)) {
        // at something to see or do that still stands: they stay, and come out by its door as it is now
        const way = net.edges.find((e) => e.kind === 'see' && e.hut === g.at);
        if (way) g.node = way.to;
        else {
          this.unhook(g);
          g.state = GuestState.Decide;
          g.node = this.nearestNode(g.x, g.z);
        }
      } else if (g.state === GuestState.Eat && (!g.hut || !g.hut.open || !this.resort.buildings.includes(g.hut))) {
        // (or they were looking round the village on the mountain: they carry on from where they stand)
        // the hut closed under them
        this.unhook(g);
        g.state = GuestState.Decide;
        g.node = this.nearestNode(g.x, g.z);
      }
    }
    for (const lr of this.lifts.values()) {
      // down as well as up: where its kind takes skiers down, and wherever people on foot are about and it carries them
      const foot = !!net.foot && !onSnow(lr.lift.type) && lr.lift.summer;
      lr.down = lr.type.down > 0 || foot;
      lr.seatsDown = foot ? lr.type.seats : Math.max(1, Math.round(lr.type.seats * lr.type.down));
    }
    this.fitBuses();
    this.measureDemand();
    this.pickSides();
  }

  /** Nothing is skied today: whoever is on the mountain walks or rides a bike. */
  get summer(): boolean {
    return this.net.summer;
  }

  /** Queue on the side people come from; leave by the side the runs start on. */
  private pickSides(): void {
    const net = this.net;
    for (const lr of this.lifts.values()) {
      const L = lr.lift;
      L.stations.forEach((st, k) => {
        const { ux, uz } = lr.axis(k);
        const node = net.stationNode(L, k);
        let from = 0;
        let to = 0;
        for (const e of net.edges) {
          if (e.kind !== 'walk') continue;
          if (e.to === node && e.from !== node) from += Math.sign((e.ax - st.x) * -uz + (e.az - st.z) * ux);
          if (e.from === node) to += Math.sign((e.bx - st.x) * -uz + (e.bz - st.z) * ux);
        }
        const last = L.stations.length - 1;
        if (k === last) {
          lr.xSide[k] = to !== 0 ? Math.sign(to) : 1;
          lr.qSide[k] = -lr.xSide[k];
        } else {
          lr.qSide[k] = from !== 0 ? Math.sign(from) : 1;
          lr.xSide[k] = k === 0 ? -lr.qSide[k] : to !== 0 ? Math.sign(to) : -lr.qSide[k];
        }
      });
    }
  }

  private nearestNode(x: number, z: number): number {
    let best = this.net.village;
    let bd = Infinity;
    for (const n of this.net.nodes) {
      const d = (n.x - x) ** 2 + (n.z - z) ** 2;
      if (d < bd) {
        bd = d;
        best = n.id;
      }
    }
    return best;
  }

  /** A lift is going away: everyone on it or waiting for it is set down at the nearest junction. */
  private dump(lr: LiftRun): void {
    const free = (g: Guest, st: number) => {
      const p = lr.lift.stations[Math.min(lr.lift.stations.length - 1, Math.max(0, st))];
      g.x = p.x;
      g.z = p.z;
      g.lift = null;
      g.carrier = -1;
      g.state = GuestState.Decide;
      g.pose = POSE.stand;
      g.edge = null;
      g.lost = true;
    };
    for (const list of lr.aboard) {
      for (const g of list) free(g, g.dest);
      list.length = 0;
    }
    for (const q of [lr.qUp, lr.qDown]) {
      q.forEach((list, st) => {
        for (const g of list) free(g, st);
        list.length = 0;
      });
    }
    lr.riders = 0;
  }

  /**
   * Look at the snow on every stretch of run and rope off those with too little. Returns the
   * names of runs that shut or reopened, for the news.
   *
   * At the morning's look (`morning`), before anyone is on the mountain, and on a run that has not
   * been looked at yet, a rope is a rope: nobody passes. At the look every full hour (`hourly`) what
   * has lost its snow since is closed too, but as a run shut by the owner's hand is: nobody is sent
   * there any more, and whoever is above it with no other way still comes down. Called at any other
   * time (the network was redrawn, an avalanche came down, the lights went on) ropes only come down.
   */
  applySnow(snowAt: (x: number, z: number) => number, force = false, morning = false, hourly = false): { shut: string[]; opened: string[] } {
    this.snowAt = snowAt;
    const net = this.net;
    const shut: string[] = [];
    const opened: string[] = [];
    let changed = false;
    /** the runs that are skied today: the others are paths, or nothing, and need no snow */
    const skied = new Set<Run>();
    for (const e of net.edges) if (e.kind === 'run' && e.who === SKI) skied.add(e.run!);
    const before = new Map<number, number>();
    const depths = new Map<number, Float32Array>();
    for (const r of this.resort.runs) {
      before.set(r.id, r.shutLength);
      r.shutLength = 0;
      r.roped = [];
      r.walked = 0;
      r.thin = 0;
      if (!skied.has(r)) {
        r.snow = 0;
        r.bare = null;
        continue;
      }
      r.snow = Infinity;
      // the snow down the run: natural snow where it lies, machine snow where the cannons reach
      const d = new Float32Array(r.count);
      const fresh = morning || !r.bare || r.bare.length !== r.count;
      if (fresh) r.bare = new Uint8Array(r.count);
      const flags = r.bare!;
      const keep = r.rule === 'ski';
      // (what the morning roped off; the rest that is found bare was closed during the day)
      const early = fresh ? null : flags.slice();
      for (let i = 0; i < r.count; i++) {
        d[i] = this.resort.runDepth(r, i, snowAt);
        const none = d[i] < SNOW_MIN;
        // (on a run the owner keeps open nothing is roped off: what is marked is the bare ground, where people walk)
        flags[i] = keep ? (d[i] < BARE_CM ? 2 : 0) : none && (fresh || hourly || flags[i]) ? 1 : 0;
      }
      // On a run the snow decides for, what has lost its snow is roped off (1), however short: nobody
      // is sent across bare ground. Only where the owner has said so is a short stretch walked
      // across with the skis off instead (2).
      const across = this.resort.rules.walkAcross;
      if (!keep && across > 0) {
        const most = Math.max(1, Math.round(across / RUN_STEP));
        for (let i = 0; i < r.count; ) {
          if (!flags[i]) {
            i++;
            continue;
          }
          let j = i;
          while (j < r.count && flags[j]) j++;
          if (j - i <= most) flags.fill(2, i, j);
          i = j;
        }
      }
      // closed since the morning (3), and there the ground itself is bare (4): walked by those who still have to come down it
      if (early && !keep) for (let i = 0; i < r.count; i++) if (flags[i] === 1 && early[i] !== 1) flags[i] = d[i] < BARE_CM ? 4 : 3;
      depths.set(r.id, d);
    }
    /** something was closed since the morning */
    let late = false;
    for (const e of net.edges) {
      if (e.kind !== 'run') continue;
      const run = e.run!;
      if (e.who !== SKI) {
        // a path needs no snow
        if (e.soft !== run.closed) changed = true;
        e.soft = run.closed;
        e.shut = false;
        e.thin = 0;
        continue;
      }
      const d = depths.get(run.id);
      const flags = run.bare;
      if (!d || !flags) continue;
      // the barest place on the stretch, and whether the morning found any of it too bare to ski
      let snow = Infinity;
      let bare = false;
      let since = false;
      let afoot = 0;
      let points = 0;
      for (let i = e.i0; i <= e.i1 && i < d.length; i++) {
        if (d[i] < snow) snow = d[i];
        if (flags[i] === 1) bare = true;
        if (flags[i] >= 3) since = true;
        if (flags[i] === 2) afoot++;
        points++;
      }
      const was = e.shut;
      const soft = run.closed || since;
      if (since) late = true;
      if (e.soft !== soft) changed = true;
      e.soft = soft;
      // a run the owner keeps open is skied whatever lies on it: thin cover is skied, and bare ground is walked
      const kept = run.rule === 'ski';
      const carry = points > 0 ? afoot / points : 0;
      if (Math.abs(e.carry - carry) > 0.02 || (carry > 0) !== (e.carry > 0)) changed = true;
      e.carry = carry;
      // in the evening a run without lights is as shut as one without snow
      // and one under avalanche snow, or under a slope that is about to let go, is shut whatever lies on it
      e.shut = (bare && !kept) || (this.evening && !(run.lights && run.lightsOn)) || this.resort.avalanches.blocks(run, e.i0, e.i1);
      e.thin = bare || since || snow < SNOW_MIN ? 1 : Math.max(0, Math.min(1, (SNOW_GOOD - snow) / (SNOW_GOOD - SNOW_MIN)));
      if (e.shut !== was) changed = true;
      run.snow = Math.min(run.snow, snow);
      run.walked += e.length * carry;
      if ((bare || since) && !kept) {
        run.shutLength += e.length;
        run.roped!.push([e.i0 * RUN_STEP, Math.min(run.length, e.i1 * RUN_STEP)]);
      } else run.thin = Math.max(run.thin, e.thin);
    }
    for (const r of this.resort.runs) {
      if (!skied.has(r)) continue;
      if (!isFinite(r.snow)) {
        r.snow = this.resort.runDepth(r, r.count - 1, snowAt);
      }
      // (roped stretches that touch are one)
      if (r.roped && r.roped.length > 1) {
        r.roped.sort((p, q) => p[0] - q[0]);
        const joined: [number, number][] = [r.roped[0]];
        for (const s of r.roped.slice(1)) {
          const last = joined[joined.length - 1];
          if (s[0] <= last[1] + RUN_STEP) last[1] = Math.max(last[1], s[1]);
          else joined.push(s);
        }
        r.roped = joined;
      }
      const was = before.get(r.id) ?? 0;
      if (r.shutLength > 0 && was === 0) shut.push(r.name);
      else if (r.shutLength === 0 && was > 0) opened.push(r.name);
    }
    if (changed || force) {
      solveNetwork(net);
      this.aheadIn = 0;
      this.lunchKnown = false;
      this.homeNow.clear();
      this.homeThen.clear();
      this.measureDemand(this.evening ? this.eveningDemand : this.demand);
      // anyone with a plan that crosses a roped-off stretch thinks again
      for (const g of this.guests) if (g.path.some((e) => e.shut || (hourly && e.kind === 'run' && e.soft))) g.path.length = 0;
      // and a lift that leads only to what is roped off has nobody to carry (the evening's lifts are another matter)
      if (!this.evening) {
        const needed = liftNeeds(net);
        // (closed during the day: the lifts that turn go on turning, for the people who are up there)
        if (late) for (const l of this.resort.lifts) if (!l.idle) needed.add(l.id);
        this.resort.setNeeded(needed);
        this.doors();
      }
    }
    this.snowKnown = true;
    if (this.evening) this.markEveningLifts();
    return { shut, opened };
  }
  /** `applySnow` has run since the network was last drawn */
  snowKnown = false;
  /** how to ask for the snow at a place: kept from the last `applySnow`, for when the lights go on or off */
  private snowAt: ((x: number, z: number) => number) | null = null;

  /** Share of the piste length that is skied today, 0..1. */
  get openShare(): number {
    let all = 0;
    let open = 0;
    for (const r of this.resort.runs) {
      all += r.length;
      if (r.use === 'ski') open += r.length - Math.min(r.length, r.shutLength);
    }
    return all > 0 ? open / all : 1;
  }
  /** How much there is to ski, summed over the four kinds of skier: 0 when nobody could ski anything. */
  get skiOffer(): number {
    return sum4(this.demand);
  }

  /** How much each kind of skier finds to ski from the village, and so how many would come. */
  private measureDemand(into: number[] = this.demand): void {
    const boost = this.resort.boosts();
    const net = this.net;
    this.measureWalkers();
    this.squareLink = Math.max(0.6, hamletLink(net));
    const pull = net.gates.map(() => [0, 0, 0, 0]);
    this.gatePull = pull;
    const S = net.ski;
    if (!S) {
      into.fill(0);
      this.nurseryGate = [];
      return;
    }
    // where a ticket for the nursery lifts alone can be sold: a carpet or a drag lift a walk from the way in
    this.nurseryGate = net.gates.map((gate) => {
      this.gather(gate.node);
      return this.acts.some((a) => a.e.kind === 'lift' && a.e.s1 > a.e.s0 && a.e.lift!.status !== 'closed' && LIFT_TYPES[a.e.lift!.type].family === 'drag');
    });
    const nursery = this.nurseryGate.some(Boolean) ? this.beginnerDraw : 0;
    for (let k = 0; k < 4; k++) {
      // what the resort offers is everything that can be reached from one way in or another
      let offer = 0;
      let lifts = 0;
      const counted = new Set<number>();
      net.gates.forEach((gate, gi) => {
        const home = S.homes[gi][k];
        const seen = new Uint8Array(net.nodes.length);
        const stack = [gate.node];
        seen[gate.node] = 1;
        let own = 0;
        let ownLifts = 0;
        const mine = new Set<number>();
        while (stack.length) {
          const n = stack.pop()!;
          for (const e of net.nodes[n].out) {
            if ((e.who && !(e.who & SKI)) || !isFinite(home[e.to])) continue;
            if (e.kind === 'run') {
              // (a path is a way through for someone on skis, with them on the shoulder: it counts for nothing)
              const piste = e.who === SKI;
              if (e.shut || (piste && e.cls > k + 1)) continue;
              // people come for what they can ski, not for what they could survive
              // (nor for the part of a piste that lies bare and is walked; one that is mostly walked is no piste today)
              const worth = piste && !e.soft && e.ahead <= k && e.carry < 0.5 ? (fit(k, e.cls) * e.length * (1 - e.carry)) / 1000 : 0;
              if (!mine.has(e.id)) {
                mine.add(e.id);
                own += worth;
              }
              if (!counted.has(e.id) && !e.soft) {
                counted.add(e.id);
                offer += worth;
              }
            } else if (e.kind === 'lift') {
              lifts++;
              ownLifts++;
            }
            if (!seen[e.to]) {
              seen[e.to] = 1;
              stack.push(e.to);
            }
          }
        }
        // where people leave the car: by how much lies ahead from there, and how soon
        pull[gi][k] = ownLifts && own > 0.05 ? Math.max(1e-3, S.appeal[k][gate.node]) : 0;
      });
      into[k] = lifts && offer > 0.05 ? SKILL_SHARE[k] * draw(offer) * (1 + this.trade.skiers[k] + boost.skiers[k] + (k === 0 ? nursery : 0)) : 0;
    }
  }

  /** How many walkers the lifts, paths, huts and height would draw; and how many with bikes the trails would. */
  private measureWalkers(): void {
    const boost = this.resort.boosts();
    const net = this.net;
    const w = this.resort.world;
    const F = net.foot;
    const huts = Math.min(3, this.resort.buildings.filter((b) => b.open && BUILDING_TYPES[b.kind].role === 'food').length);
    // a beach, a coaster, a rope course: each is a reason more to come up for the day
    const fun = Math.min(4, this.resort.buildings.filter((b) => b.open && SUMMER_FUN.includes(b.kind)).length);
    const pull = net.gates.map(() => [0, 0, 0, 0]);
    this.footGate = pull;
    let gazeSum = 0;
    let allSum = 0;
    for (let k = 0; k < 4; k++) {
      let km = 0;
      let lifts = 0;
      let top = w.village.y;
      let view = 0;
      /** what there is to ride up for and look at: the best table with a view, the things to see, the village on the mountain */
      let table = 0;
      let lures = 0;
      let hamlet = false;
      const sights = new Set<number>();
      const counted = new Set<number>();
      if (F) net.gates.forEach((gate, gi) => {
        const home = F.homes[gi][k];
        const seen = new Uint8Array(net.nodes.length);
        const stack = [gate.node];
        seen[gate.node] = 1;
        let own = 0;
        let ownLifts = 0;
        const mine = new Set<number>();
        while (stack.length) {
          const n = stack.pop()!;
          for (const e of net.nodes[n].out) {
            // (a trail kept for bikes is nothing to a walker, nor is a piste that is skied or a lift that carries only skiers)
            if ((e.who && !(e.who & FEET)) || !isFinite(home[e.to])) continue;
            if (e.kind === 'run') {
              if (e.cls > k + 1) continue;
              if (!mine.has(e.id)) {
                mine.add(e.id);
                own += e.length / 1000;
              }
              if (!counted.has(e.id)) {
                counted.add(e.id);
                km += e.length / 1000;
              }
              view = Math.max(view, e.run!.scenery);
            } else if (e.kind === 'lift') {
              lifts++;
              ownLifts++;
            } else if (e.kind === 'eat') table = Math.max(table, sightGain(e, net.summer));
            else if (e.kind === 'see') {
              if (!e.hut) hamlet = true;
              else if (!sights.has(e.hut.id)) {
                sights.add(e.hut.id);
                lures += sightGain(e, net.summer);
              }
            }
            if (!seen[e.to]) {
              seen[e.to] = 1;
              stack.push(e.to);
              top = Math.max(top, w.heightAt(net.nodes[e.to].x, net.nodes[e.to].z));
              view = Math.max(view, this.resort.scenery.open01(net.nodes[e.to].x, net.nodes[e.to].z));
            }
          }
        }
        pull[gi][k] = ownLifts && (own > 0.05 || F.lure[k][gate.node] > 0.02) ? Math.max(1e-3, F.appeal[k][gate.node] + F.lure[k][gate.node]) : 0;
      });
      // paths to walk, somewhere to sit down, height, and the best view the lifts and paths lead to
      const walks = lifts && km > 0.05 ? 45 + 110 * Math.sqrt(km) + 24 * huts + 20 * fun + (top - w.village.y) / 18 + 130 * viewBonus(view) : 0;
      // People who do not ski ride up all the same, for a table with a view, a platform, a bridge, the old village.
      // On a skiing day they are a crowd of their own; in summer they are the walkers, and only the village brings more.
      const gaze = lifts ? (net.summer ? (hamlet ? 70 : 0) : 260 * table + 60 * Math.min(1.5, lures) + (hamlet ? 150 : 0)) : 0;
      this.footDemand[k] = HIKER_SHARE[k] * (walks + gaze) * (1 + this.trade.walkers + boost.walkers);
      gazeSum += HIKER_SHARE[k] * gaze;
      allSum += HIKER_SHARE[k] * (walks + gaze);
    }
    this.gazers = allSum > 0 ? gazeSum / allSum : 0;
    // those who come with a bike: for the trails of their own level that a lift carries them up to
    const B = net.bike;
    const bpull = net.gates.map(() => [0, 0, 0, 0]);
    for (let k = 0; k < 4; k++) {
      let km = 0;
      let lifts = 0;
      if (B) {
        const counted = new Set<number>();
        net.gates.forEach((gate, gi) => {
          const home = B.homes[gi][k];
          const seen = new Uint8Array(net.nodes.length);
          const stack = [gate.node];
          seen[gate.node] = 1;
          let own = 0;
          let ownLifts = 0;
          while (stack.length) {
            const n = stack.pop()!;
            for (const e of net.nodes[n].out) {
              if ((e.who && !(e.who & BIKE)) || !isFinite(home[e.to])) continue;
              if (e.kind === 'run') {
                if (e.cls > k + 1) continue;
                if (e.cls <= k) {
                  own += e.length / 1000;
                  if (!counted.has(e.id)) {
                    counted.add(e.id);
                    km += (fit(k, e.cls) * e.length) / 1000;
                  }
                }
              } else if (e.kind === 'lift') {
                lifts++;
                ownLifts++;
              }
              if (!seen[e.to]) {
                seen[e.to] = 1;
                stack.push(e.to);
              }
            }
          }
          bpull[gi][k] = ownLifts && own > 0.05 ? Math.max(1e-3, B.appeal[k][gate.node]) : 0;
        });
      }
      this.bikeDemand[k] = lifts && km > 0.15 ? BIKER_SHARE[k] * (15 + 95 * Math.sqrt(km)) : 0;
    }
    this.bikePull = bpull;
    // those who come for the cross-country track: for the kilometres of it they can ski from where they arrive
    // (a stretch above them counts for half), and a little more where there is somewhere on the way to sit down
    const X = net.xc;
    const xpull = net.gates.map(() => [0, 0, 0, 0]);
    for (let k = 0; k < 4; k++) {
      let km = 0;
      let huts = 0;
      if (X) {
        const counted = new Set<number>();
        const doors = new Set<Building>();
        net.gates.forEach((gate, gi) => {
          const home = X.homes[gi][k];
          const seen = new Uint8Array(net.nodes.length);
          const stack = [gate.node];
          seen[gate.node] = 1;
          let own = 0;
          while (stack.length) {
            const n = stack.pop()!;
            for (const e of net.nodes[n].out) {
              if ((e.who && !(e.who & XC)) || !isFinite(home[e.to])) continue;
              if (e.kind === 'run') {
                if (e.shut || e.cls > k + 1) continue;
                // (each stretch once: it is skied both ways)
                if (!e.back) {
                  own += e.length / 1000;
                  if (!counted.has(e.id)) {
                    counted.add(e.id);
                    km += ((e.cls > k ? 0.5 : 1) * e.length) / 1000;
                  }
                }
              } else if (e.kind === 'eat') {
                if (e.hut!.open && !doors.has(e.hut!)) doors.add(e.hut!);
                continue;
              } else if (e.kind === 'see') continue;
              if (!seen[e.to]) {
                seen[e.to] = 1;
                stack.push(e.to);
              }
            }
          }
          xpull[gi][k] = own > 0.2 ? Math.max(1e-3, X.appeal[k][gate.node]) : 0;
        });
        huts = doors.size;
      }
      this.xcDemand[k] = km > 0.4 ? NORDIC_SHARE[k] * (20 + 80 * Math.sqrt(km)) * (1 + 0.08 * Math.min(3, huts)) : 0;
    }
    this.xcPull = xpull;
  }

  // ---------------------------------------------------------------------------------------
  // time

  /** Advance by `dt` skiing seconds. */
  step(dt: number): void {
    let left = dt;
    while (left > 1e-6) {
      const h = Math.min(1, left);
      // (of the steps one call takes, only the last is ever seen)
      this.seen = left - h <= 1e-6;
      this.tick(h);
      left -= h;
    }
    this.seen = true;
  }

  /** A new day: yesterday goes into the books. */
  endDay(): void {
    const t = this.today;
    t.mood = this.moodN ? this.moodSum / this.moodN : 0;
    this.history.push(t);
    if (this.history.length > 192) this.history.shift();
    this.today = { day: this.clock.day, visitors: 0, mood: 0, rides: 0, rescued: 0, peak: 0 };
    this.gateCarsYesterday = this.gateCars.slice();
    this.gateCameYesterday = this.gateCame.slice();
    this.gateCars.fill(0);
    this.gateCame.fill(0);
    this.busRidesYesterday = this.busRides;
    this.busRides = 0;
    this.busWaitedLong = 0;
    this.fieldCars = 0;
    this.sawYesterday = this.sawToday;
    this.sawToday = 0;
    this.bikersYesterday = this.bikersToday;
    this.bikersToday = 0;
    this.boardersYesterday = this.boardersToday;
    this.boardersToday = 0;
    this.nordicYesterday = this.nordicToday;
    this.nordicToday = 0;
    this.lookedYesterday = this.lookedToday;
    this.lookedToday = 0;
    this.sawOnFootYesterday = this.sawOnFoot;
    this.sawOnFoot = 0;
    this.visiting.clear();
    this.visitedToday.clear();
    this.spots.clear();
    this.sitting.clear();
    this.sunsetSky = -1;
    this.pausedToday = 0;
    this.moodSum = 0;
    this.moodN = 0;
    this.thoughts.clear();
    this.runToday.clear();
    this.wishYesterday = this.wishToday;
    this.wishToday = new WishDay();
    for (const lr of this.lifts.values()) {
      lr.ridesToday = 0;
      lr.downToday = 0;
      lr.waitSum = 0;
      lr.waitN = 0;
    }
    // yesterday's tracks fade
    let peak = 1;
    for (let i = 0; i < this.traffic.length; i++) {
      const v = (this.traffic[i] *= 0.45);
      if (v > peak) peak = v;
    }
    this.trafficPeak = peak;
    // anyone still out is taken home
    for (const g of this.guests) {
      if (g.state === GuestState.Gone) continue;
      this.unhook(g);
      g.state = GuestState.Gone;
    }
    this.guests.length = 0;
    this.eating.clear();
    this.bound.clear();
    this.wentOn.clear();
    this.lunchKnown = false;
    this.seats.clear();
  }

  /** Mean mood of those on the mountain now. */
  moodNow(): number {
    if (!this.guests.length) return this.rating;
    let s = 0;
    for (const g of this.guests) s += g.mood;
    return s / this.guests.length;
  }

  /** What visitors are saying today, most common first. */
  /** is there anywhere open to eat on the mountain */
  /**
   * Hungry for a good while. Hungry at noon is a normal day and someone a lift ride from a table says nothing;
   * the complaint is for no table anywhere, none within reach, or every one taken.
   */
  private hungry(g: Guest): void {
    let why = '';
    if (this.anyFood) {
      if (g.turnedAway) why = 'full';
      else if ((tablesOf(this.net, g.kind).food[g.skill]?.[g.node] ?? Infinity) > LUNCH_IN_REACH) why = 'far';
      else return;
    }
    g.hungrySaid = true;
    this.think(g, 'hungry', why);
  }

  private get anyFood(): boolean {
    return this.resort.buildings.some((b) => b.open && BUILDING_TYPES[b.kind].role === 'food');
  }

  topThoughts(limit = 6): Thought[] {
    const out: Thought[] = [];
    for (const [key, count] of this.thoughts) {
      const cut = key.indexOf('|');
      const code = key.slice(0, cut) as ThoughtCode;
      const subject = key.slice(cut + 1);
      out.push({ code, subject, text: THOUGHT_TEXT[code](subject), bad: BAD[code], count });
    }
    out.sort((a, b) => b.count - a.count);
    return out.slice(0, limit);
  }

  think(g: Guest, code: ThoughtCode, subject: string): void {
    const key = `${code}|${subject}`;
    g.thought = THOUGHT_TEXT[code](subject);
    // counted once a visitor, so the tally reads against the day's visitors: "600 of 700 found nowhere to eat"
    if (g.said.has(key)) return;
    g.said.add(key);
    this.thoughts.set(key, (this.thoughts.get(key) ?? 0) + 1);
  }

  private tick(h: number): void {
    if (this.doorsStale) {
      this.doorsStale = false;
      if (!this.evening) this.doors();
    }
    if (this.demandStale) {
      this.demandStale = false;
      this.measureDemand(this.evening ? this.eveningDemand : this.demand);
    }
    this.arrive(h);
    for (const lr of this.lifts.values()) this.runLift(lr, h);
    if (this.busLine) this.runBuses(h);
    const guests = this.guests;
    // appetite builds through the morning and faster around midday
    const hour = this.clock.hour;
    const appetite = (h / (3.3 * SECONDS_PER_HOUR)) * (hour > 11.4 && hour < 13.6 ? 1.9 : 1);
    const wet = this.conditions.rain > 0.15 ? this.conditions.rain : 0;
    for (let i = 0; i < guests.length; i++) {
      const g = guests[i];
      // nobody gets hungrier at the table
      if (g.state !== GuestState.Eat) {
        g.hunger += appetite;
        if (g.hunger > 1) {
          g.mood -= h * 0.012;
          if (g.hunger > HUNGRY_TOO_LONG && !g.hungrySaid) this.hungry(g);
        }
      }
      if (g.state === GuestState.Ride) {
        const lr = g.lift;
        if (lr && lr.chill > 0) {
          const was = g.cold;
          g.cold += lr.chill * h;
          if (g.cold > 0.9) {
            g.mood -= h * 0.01;
            if (was <= 0.9) this.think(g, 'cold', lr.lift.name);
          }
        }
      } else if (wet > 0 && g.state !== GuestState.Eat && this.rnd() < h / 30) {
        // out in the rain, below where it turns to snow
        if (this.resort.world.heightAt(g.x, g.z) < this.conditions.rainTo) {
          g.mood -= 30 * 0.006 * wet;
          if (this.rnd() < 0.15) this.think(g, 'wet', g.kind === SKI ? '' : g.kind === BIKE ? 'Riding' : 'Walking');
        }
      }
      switch (g.state) {
        case GuestState.Decide:
          this.choose(g);
          break;
        case GuestState.Walk:
          this.walk(g, h);
          break;
        case GuestState.Ski:
          this.ski(g, h);
          break;
        case GuestState.Queue:
          this.queue(g, h);
          break;
        case GuestState.Down:
          g.timer -= h;
          if (g.timer <= 0) {
            if (g.hurtFor > 0) this.carried(g);
            else {
              g.state = GuestState.Ski;
              g.pose = POSE.ski;
              // (they fell out in a turn, and with no speed there is no turn: from there back onto their line by degrees)
              g.over = -1;
            }
          }
          break;
        case GuestState.Wait:
          g.timer -= h;
          g.stuck += h;
          if (g.timer <= 0) g.state = GuestState.Decide;
          break;
        case GuestState.Eat:
          g.timer -= h;
          if (g.at) {
            if (g.timer <= 0) this.comeOut(g);
            else if (MOVING[g.at.kind]) this.placeAt(g, g.at);
          } else if (g.staying) {
            // until the sun is down, and a little longer
            if (hour >= sunsetHour(this.clock.green) + 0.25 || hour < 6) this.supperOver(g);
          } else if (g.timer <= 0) this.fed(g);
          break;
        case GuestState.Bus:
          this.onBus(g, h);
          break;
        default:
          break;
      }
    }
    // those who left make room
    for (let i = guests.length - 1; i >= 0; i--) {
      if (guests[i].state !== GuestState.Gone) continue;
      guests[i] = guests[guests.length - 1];
      guests.pop();
    }
    if (guests.length > this.today.peak) this.today.peak = guests.length;
    this.statsAt -= h;
    if (this.statsAt <= 0) {
      this.statsAt = 2;
      this.runNow.clear();
      for (const g of guests) {
        if (g.state !== GuestState.Ski && g.state !== GuestState.Down) continue;
        const id = g.edge!.run!.id;
        this.runNow.set(id, (this.runNow.get(id) ?? 0) + 1);
      }
      this.crowdAt -= 2;
      if (this.crowdAt <= 0) {
        this.crowdAt = 20;
        this.crowds();
      }
    }
  }

  /** A table is spoken for by whoever sits at it and whoever is already walking to it. */
  private full(b: Building): boolean {
    return (this.eating.get(b.id) ?? 0) + (this.bound.get(b.id) ?? 0) >= seatsOf(b);
  }

  /** The way to lunch as it is this minute: past the places that are full. */
  private lunchRoom(kind = SKI): Float32Array[] {
    const net = this.net;
    if (!this.lunchKnown) {
      this.lunchKnown = true;
      this.lunchFull = net.edges.some((e) => e.kind === 'eat' && e.hut!.open && !BUILDING_TYPES[e.hut!.kind].drink && this.full(e.hut!));
      this.lunchFree = {};
    }
    if (!this.lunchFull) return tablesOf(net, kind).food;
    return (this.lunchFree[kind] ??= lunchWithRoom(net, (b) => this.full(b), kind));
  }

  /**
   * The way home as things stand this minute. While every lift carries it is the tables' own. With a
   * lift standing (shut, held by the wind, a stretch of it switched off) it is reckoned without that
   * ride: whoever can get down another way does, and nobody sets off for a lift that is not turning.
   */
  private homeAsIs(kind: number, gate: number, k: number, tables: Float32Array): Float32Array {
    if (!this.standing) return tables;
    const key = (gate * 8 + kind) * 4 + k;
    let t = this.homeNow.get(key);
    if (!t) this.homeNow.set(key, (t = homeAsItStands(this.net, kind, k, this.net.gates[gate].node)));
    return t;
  }

  /** The same with the queues as they stand, for those on foot or on a bike, who mostly ride down. Reckoned afresh every twenty seconds, for those who ask. */
  private homeQueued(kind: number, gate: number, k: number): Float32Array {
    const key = (gate * 8 + kind) * 4 + k;
    let t = this.homeThen.get(key);
    if (!t) {
      const wait = (e: NetEdge): number => this.lifts.get(e.lift!.id)?.waitFor(e.s0, e.s1 < e.s0) ?? 0;
      this.homeThen.set(key, (t = homeAsItStands(this.net, kind, k, this.net.gates[gate].node, wait)));
    }
    return t;
  }

  /** Which rides stand still: looked at with the crowds, and the ways home reckoned afresh when it changes. */
  private lookAtLifts(): void {
    let sig = '';
    for (const e of this.net.edges) if (e.kind === 'lift' && !carrying(e)) sig += `${e.id},`;
    if (sig === this.standing) return;
    this.standing = sig;
    this.homeNow.clear();
    this.homeThen.clear();
  }

  /** Where the crowds are, looked at every twenty seconds: who is walking to which table, and the queues at each junction. */
  private crowds(): void {
    const net = this.net;
    this.lookAtLifts();
    this.homeThen.clear();
    this.bound.clear();
    for (const lr of this.lifts.values()) {
      lr.coming.length = 0;
      lr.comingDown.length = 0;
    }
    for (const g of this.guests) {
      // a plan is kept last step first: a table at its head is where they are going
      const goal = g.path.length ? g.path[0] : null;
      if (goal && goal.kind === 'eat') this.bound.set(goal.hut!.id, (this.bound.get(goal.hut!.id) ?? 0) + 1);
      // and a lift at its head is a queue they will be standing in: whoever chooses after them reckons with them
      if (goal && goal.kind === 'lift') {
        const lr = this.lifts.get(goal.lift!.id);
        const list = lr ? (goal.s1 < goal.s0 ? lr.comingDown : lr.coming) : null;
        if (list) list[goal.s0] = (list[goal.s0] ?? 0) + 1;
      }
    }
    this.lunchKnown = false;
    if (this.waitAt.length !== net.nodes.length) {
      this.waitAt = new Float32Array(net.nodes.length).fill(Infinity);
      this.near = new Float32Array(net.nodes.length).fill(Infinity);
    }
    const waitAt = this.waitAt;
    for (const n of net.nodes) {
      let w = Infinity;
      for (const e of n.out) {
        if (e.kind !== 'lift') continue;
        const lr = this.lifts.get(e.lift!.id);
        if (lr && lr.runs(e.s0, e.s1)) w = Math.min(w, lr.waitFor(e.s0, e.s1 < e.s0));
      }
      waitAt[n.id] = w;
    }
    // a station a short walk off is an alternative too (one step: the stations of a base stand together)
    for (const n of net.nodes) {
      let w = waitAt[n.id];
      for (const e of n.out) if (e.kind === 'walk' && e.time < 150) w = Math.min(w, this.queueAtFoot(e.to) + e.time);
      this.near[n.id] = w;
    }
    // every minute: what each place leads on to, as the queues stand
    if (--this.aheadIn <= 0) {
      this.aheadIn = 3;
      this.lookAhead();
    }
  }

  /**
   * People know where the queues are: what lies ahead of a place is worth less while the lift it
   * leads to has a long queue, and a way round by lifts that have none is worth as much as ever.
   */
  private lookAhead(): void {
    const net = this.net;
    const wait = (e: NetEdge): number => {
      const lr = this.lifts.get(e.lift!.id);
      if (!lr) return 0;
      return lr.runs(e.s0, e.s1) ? lr.waitFor(e.s0, e.s1 < e.s0) : Infinity;
    };
    if (net.ski || !net.foot) aheadWith(net, SKI, wait, queuePain, this.ahead, this.aheadVia);
    if (net.foot) aheadWith(net, FEET, wait, queuePain, this.aheadFoot);
    if (net.bike) aheadWith(net, BIKE, wait, queuePain, this.aheadBike);
  }

  /**
   * Where carrying on from a place leads: the lift they would take next, and whether the runs it serves
   * are still new to them or skied to death. Getting on a lift is judged by this (`FRESH_LIFT`), so
   * skiing on down toward another lift has to be judged by it too: otherwise nobody rides back up to a
   * piste they have just skied, and all of them ski on down to queue for a lift to the very same piste.
   */
  private freshAhead(g: Guest, node: number): number {
    const via = this.aheadVia[g.skill];
    if (!via || via.length !== this.net.nodes.length) return 0;
    let t = 0;
    for (let step = 0; step < 10; step++) {
      const e = via[node];
      if (!e) return 0;
      if (e.kind === 'lift') return later(t) * FRESH_LIFT * (0.5 - this.wearAbove(g, e.to));
      if (e.kind !== 'run' && e.kind !== 'walk') return 0;
      t += timeOf(e, g.skill);
      node = e.to;
    }
    return 0;
  }

  /** The queue at a junction's own lifts, s. */
  private queueAtFoot(node: number): number {
    return this.waitAt[node] ?? Infinity;
  }

  // ---------------------------------------------------------------------------------------
  // arriving and leaving

  /** Share of a day's visitors who turn up in the hour around `hour`. */
  private static arrivals(hour: number): number {
    if (hour < 8.25 || hour > 13.5) return 0;
    const f = hour < 9.5 ? (hour - 8.25) / 1.25 : (13.5 - hour) / 4;
    return f / 2.625;
  }
  /** The same for those who come by car or from a bed, with what the afternoon ticket does to it. */
  private arrivalsAt(hour: number): number {
    return People.arrivals(hour) * (hour > 12.25 ? this.late : this.early);
  }

  /** Share of an evening's visitors who turn up in the hour around `hour`. */
  private static eveningArrivals(hour: number): number {
    if (hour < EVENING_OPEN || hour > EVENING_OPEN + 2) return 0;
    return hour < EVENING_OPEN + 0.5 ? (hour - EVENING_OPEN) / 0.5 : (EVENING_OPEN + 2 - hour) / 1.5;
  }

  /** guests who slept up on the mountain last night and have not set off yet */
  private origins: { x: number; z: number; n: number; left: number; acc: number; node: number }[] = [];

  /** Last night's guests on the mountain: where they slept and how many. They set off from there as the lifts open. */
  setOrigins(list: { x: number; z: number; n: number }[]): void {
    this.origins = list.map((o) => ({ ...o, left: o.n, acc: 0, node: -2 }));
  }

  /** The node of the network nearest a place, within 320 m; -1 for none. */
  private nodeNear(x: number, z: number): number {
    let best = -1;
    let bd = 320;
    this.net.nodes.forEach((nd, i) => {
      const d = Math.hypot(nd.x - x, nd.z - z);
      if (d < bd && nd.out.length) {
        bd = d;
        best = i;
      }
    });
    return best;
  }

  /** Those who slept on the mountain come out of the door between eight and a quarter past nine. */
  private wake(h: number): void {
    const hour = this.clock.hour;
    if (this.evening || hour < 8 || hour >= 9.25) return;
    for (const o of this.origins) {
      if (o.left <= 0) continue;
      if (o.node === -2) o.node = this.nodeNear(o.x, o.z);
      o.acc += ((o.n / 1.25) * h) / SECONDS_PER_HOUR;
      while (o.acc >= 1 && o.left > 0) {
        o.acc -= 1;
        o.left--;
        if (this.guests.length < 6000) this.spawn(o);
      }
    }
  }

  private arrive(h: number): void {
    const hour = this.clock.hour;
    // day visitors through the morning; those who stayed the night are out early. In the evening
    // a smaller crowd comes for the floodlit runs, most of it within the first hour.
    const rate = this.evening
      ? ((this.eveningExpected + this.eveningLodgers) * People.eveningArrivals(hour)) / SECONDS_PER_HOUR
      : (this.expected * this.arrivalsAt(hour) + (hour >= 8.25 && hour < 9.75 ? this.overnight / 1.5 : 0)) / SECONDS_PER_HOUR;
    if (rate <= 0) return;
    let anyOpen = false;
    for (const lr of this.lifts.values()) if (lr.lift.status === 'running') anyOpen = true;
    if (!anyOpen) return;
    this.wake(h);
    if (this.evening) {
      this.pending += rate * h;
      while (this.pending >= 1) {
        this.pending -= 1;
        if (this.guests.length < 6000) this.spawn();
      }
      return;
    }
    // those who drive up for the day need a place to leave the car; those who slept here do not
    const share = this.arrivalsAt(hour) / SECONDS_PER_HOUR;
    const byCar = this.expected * this.carPull * share * h;
    const t = this.today;
    const room = Math.max(0, this.parking - (t.cars ?? 0));
    const parked = Math.min(byCar, room);
    t.cars = (t.cars ?? 0) + parked;
    if (byCar > parked) {
      if (!(t.turned! > 0)) t.fullAt = hour;
      t.turned = (t.turned ?? 0) + byCar - parked;
    }
    this.pending += parked;
    while (this.pending >= 1) {
      this.pending -= 1;
      if (this.guests.length < 6000) this.spawn(undefined, 'car');
    }
    this.pendBed += rate * h - this.expected * share * h;
    while (this.pendBed >= 1) {
      this.pendBed -= 1;
      if (this.guests.length < 6000) this.spawn(undefined, 'bed');
    }
    // and those who come without a car: the valley bus and the train through the morning, the coaches all at once at nine
    const f = this.carFree;
    const burst = hour >= 8.7 && hour < 9.3 ? 1 / (0.6 * SECONDS_PER_HOUR) : 0;
    const free: [number, Came][] = [
      [f.bus * share, 'bus'],
      [f.rail * share, 'rail'],
      [f.coach * burst, 'coach'],
    ];
    free.forEach(([n, how], q) => {
      if (n <= 0) return;
      this.pendFree[q] += n * h;
      while (this.pendFree[q] >= 1) {
        this.pendFree[q] -= 1;
        if (this.guests.length < 6000) this.spawn(undefined, how);
      }
    });
  }

  /** How many day visitors' cars find room: the car parks that lead somewhere, and the rented field down the valley. */
  parkingPlaces(): number {
    const t = this.resort.transport;
    let n = t.parkRide ? TRANSPORT.parkRide.places : 0;
    this.ways.forEach((w, gi) => {
      if (this.gateLeads(gi)) n += w.places;
    });
    // where full cars park free, people share: more of them to a place
    return Math.round(n * (t.fullFree ? PER_CAR_SHARED / PER_CAR : 1));
  }

  /** Which way in someone arrives by: where the most lies ahead for them, give or take; a driver only where a place is left. */
  private pickGate(skill: number, how: Came, kind = SKI): number {
    const n = this.net.gates.length;
    if (n < 2 || how === 'bed') return 0;
    const share = this.resort.transport.fullFree ? PER_CAR_SHARED / PER_CAR : 1;
    let best = -1;
    let bestU = 0;
    for (let pass = 0; pass < 2 && best < 0; pass++) {
      for (let gi = 0; gi < n; gi++) {
        const p = (kind === BIKE ? this.bikePull : kind === FEET ? this.footGate : kind === XC ? this.xcPull : this.gatePull)[gi]?.[skill] ?? 0;
        if (p <= 0) continue;
        // (second look: every car park is full, and the car goes to the field down the valley, its people coming up by shuttle)
        if (how === 'car' && pass === 0 && this.gateCars[gi] >= this.ways[gi].places * share) continue;
        const u = p * (0.8 + 0.4 * this.rnd());
        if (u > bestU) {
          bestU = u;
          best = gi;
        }
      }
    }
    return Math.max(0, best);
  }

  /** A place to stand at a way in: among the houses of the village, or between the cars. */
  private gateSpot(gi: number, out: { x: number; z: number }, a = this.rnd() * Math.PI * 2): void {
    const w = this.ways[gi];
    const b = w?.building;
    if (!w || !b) {
      const v = this.resort.world.village;
      const rr = 8 + this.rnd() * 26;
      out.x = v.x + Math.cos(a) * rr;
      out.z = v.z + Math.sin(a) * rr;
      return;
    }
    const lx = (this.rnd() * 2 - 1) * (PARKING_LOT.hx - 5);
    const lz = (this.rnd() * 2 - 1) * (PARKING_LOT.hz - 5);
    const c = Math.cos(b.rot);
    const s = Math.sin(b.rot);
    out.x = b.x + lx * c + lz * s;
    out.z = b.z - lx * s + lz * c;
  }

  /** Someone arrives: in the village, or (having slept up there) at a door on the mountain. */
  private spawn(from?: { x: number; z: number; node: number }, how: Came = from ? 'bed' : 'car'): void {
    let d = this.evening ? this.eveningDemand : this.demand;
    // who it is: someone who comes to ski, to walk, or with a bike, each in the measure of what there is for them
    // and of what their own ticket costs (the evening is the skiers')
    const skiers = sum4(d) * Math.max(1e-6, this.pull) + (this.evening ? 0 : this.regulars / Math.max(0.1, this.repute));
    const walkers = this.evening ? 0 : sum4(this.footDemand) * Math.max(1e-6, this.walkPull);
    const bikes = this.evening || !this.net.bike ? 0 : sum4(this.bikeDemand) * Math.max(1e-6, this.walkPull);
    // (and for the cross-country track, while its tracks are set; not from a bed up on the mountain)
    const nordic = this.evening || !this.net.xc || (from && from.node >= 0) ? 0 : sum4(this.xcDemand);
    const pick = walkers + bikes + nordic > 0 ? this.rnd() * (skiers + walkers + bikes + nordic) : Infinity;
    const kind = pick < bikes ? BIKE : pick < bikes + walkers ? FEET : pick < bikes + walkers + nordic ? XC : SKI;
    const bike = kind === BIKE;
    if (kind === BIKE) d = this.bikeDemand;
    else if (kind === FEET) d = this.footDemand;
    else if (kind === XC) d = this.xcDemand;
    const sum = sum4(d);
    if (sum <= 0) return;
    let r = this.rnd() * sum;
    let skill = 0;
    for (; skill < 3; skill++) {
      r -= d[skill];
      if (r < 0) break;
    }
    const g = new Guest();
    g.id = this.nextId++;
    g.skill = skill;
    g.bike = bike;
    g.kind = kind;
    if (bike) this.bikersToday++;
    if (kind === XC) this.nordicToday++;
    if (kind === SKI) this.today.skiers = (this.today.skiers ?? 0) + 1;
    // some of those who come to ski come with a board: fewest among the experts, more of everyone where there is a park to ride
    if (kind === SKI && this.rnd() < BOARD_SHARE[skill] * (this.resort.runs.some((r) => r.feature === 'park' && r.use === 'ski' && !r.closed) ? PARK_DRAWS_BOARDS : 1)) {
      g.board = true;
      this.boardersToday++;
    }
    g.look = Math.floor(this.rnd() * 997);
    const a = this.rnd() * Math.PI * 2;
    g.came = how;
    g.gate = this.pickGate(skill, how, kind);
    g.gateId = this.net.gates[g.gate].id;
    this.gateSpot(g.gate, g, a);
    g.rx = g.x;
    g.rz = g.z;
    g.ry = NaN;
    g.node = this.net.gates[g.gate].node;
    if (how === 'car' && !this.evening) {
      // (a car that found every car park full stands in the field down the valley, and its people came up by shuttle)
      const share = this.resort.transport.fullFree ? PER_CAR_SHARED / PER_CAR : 1;
      if (this.gateCars[g.gate] < (this.ways[g.gate]?.places ?? 0) * share) this.gateCars[g.gate]++;
      else this.fieldCars++;
    }
    this.gateCame[g.gate]++;
    // from a bed on the mountain, if there is a way home from it for someone of this ability
    if (from && from.node >= 0 && isFinite(tablesOf(this.net, kind).home[skill][from.node])) {
      const nd = this.net.nodes[from.node];
      g.x = from.x + (nd.x - from.x) * 0.6 + Math.cos(a) * 5;
      g.z = from.z + (nd.z - from.z) * 0.6 + Math.sin(a) * 5;
      g.rx = g.x;
      g.rz = g.z;
      g.node = from.node;
    }
    g.mood = 56 + this.rnd() * 16;
    g.arrived = this.clock.time;
    // the keen stay longest; nobody stays past the last lift
    // of those on foot, some came up to look and to sit down somewhere with a view: lunch is half the point, and
    // when they have seen what they came for they ride down (a long lift takes a good part of the day as it is)
    g.gazer = kind === FEET && this.rnd() < this.gazers;
    g.want = 1 + (this.rnd() < 0.55 ? 1 : 0) + (this.rnd() < 0.2 ? 1 : 0);
    const stay = this.evening ? 1.5 + this.rnd() * 1.4 : kind === XC ? NORDIC_STAY[0] + this.rnd() * NORDIC_STAY[1] + skill * 0.3 : 3.4 + this.rnd() * 2.6 + skill * 0.35;
    const untilClose = ((this.evening ? EVENING_CLOSE : CLOSE_HOUR) + 0.15 - this.clock.hour) * SECONDS_PER_HOUR;
    g.evening = this.evening;
    g.leaveAt = this.clock.time + Math.min(stay * SECONDS_PER_HOUR, untilClose);
    g.lane = (this.rnd() * 2 - 1) * 0.7;
    g.phase = this.rnd() * 6.28;
    // evening skiers have had their supper, or will have it after
    g.hunger = this.evening ? this.rnd() * 0.5 : this.rnd() * 0.45 + Math.max(0, this.clock.hour - 10.5) * 0.12;
    g.budget = 14 + this.rnd() * 44 + skill * 4;
    if (g.gazer) {
      g.hunger = Math.max(g.hunger, 0.56 + this.rnd() * 0.3);
      g.budget += 25;
    }
    // a village up on the mountain is half the reason some people come: most of the walkers, a good many skiers
    // (more of them, the better the lifts serve the way up to it)
    g.curious = kind !== XC && this.net.square >= 0 && (g.gazer || this.rnd() < (kind !== SKI ? 0.8 : 0.45) * this.squareLink);
    this.guests.push(g);
    this.today.visitors++;
    if (this.evening) this.eveningVisitors++;
    this.onArrive?.(g);
  }

  private depart(g: Guest): void {
    // whatever they rode last and went nowhere from was the way home
    if (g.legs.length && g.passed) this.settle(g);
    if (g.legs.length) {
      const nd = this.net.nodes[this.net.gates[g.gate]?.node ?? -1];
      this.reached(g, { key: 'home', kind: 'home', name: 'the way home', x: nd?.x ?? g.x, z: nd?.z ?? g.z });
    }
    g.state = GuestState.Gone;
    this.moodSum += g.mood;
    this.moodN++;
    // word gets round slowly: each visitor nudges the resort's name a little
    this.rating += (g.mood - this.rating) * 0.004;
    this.onLeave?.(g);
  }

  /** Nothing they can ski leads down from here: the patrol fetches them, and they will tell everyone. */
  private rescue(g: Guest, where: string): void {
    this.unhook(g);
    this.think(g, 'stranded', where);
    g.mood = Math.min(g.mood, 8);
    this.today.rescued++;
    this.onRescue?.(g);
    this.depart(g);
  }

  /**
   * Someone is hurt and stays where they fell until help comes: the patrol from the nearest rescue
   * station or from the village, or a helicopter if that would take too long.
   */
  private hurt(g: Guest, run: Run): void {
    const help = this.resort.rescueTime(g.x, g.z);
    g.state = GuestState.Down;
    g.pose = POSE.down;
    g.speed = 0;
    g.hurtFor = help.minutes;
    g.hurtStation = help.station;
    // a helicopter is called once it is clear the patrol will be too long, and takes a while itself
    g.timer = (Math.min(help.minutes, HELICOPTER_AFTER + 6) * SECONDS_PER_HOUR) / 60;
    g.lastRun = run.id;
  }

  /** Help has come: the day is over for them, and how long it took is what they remember. */
  private carried(g: Guest): void {
    const slow = g.hurtFor > HELICOPTER_AFTER;
    const run = this.resort.pathById(g.lastRun);
    const where = run?.name ?? this.placeName(g);
    if (slow) {
      g.mood = Math.min(g.mood, 12);
      this.think(g, 'hurt', where);
    } else {
      g.mood = Math.max(30, g.mood - (g.hurtFor > 12 ? 14 : 6));
      if (g.hurtFor <= 12) this.think(g, 'patrol', where);
    }
    this.today.hurt = (this.today.hurt ?? 0) + 1;
    this.onHurt?.(g, g.hurtFor, slow, where);
    g.hurtFor = 0;
    this.unhook(g);
    this.depart(g);
  }

  /**
   * An avalanche has come down across `inside`: everyone out on the snow there is caught. They are
   * dug out and their day is over; how many there were is returned.
   */
  avalanche(inside: (x: number, z: number) => boolean, where: string): number {
    let n = 0;
    for (const g of this.guests.slice()) {
      if (g.state === GuestState.Ride || g.state === GuestState.Gone || g.state === GuestState.Eat || g.pose === POSE.inside) continue;
      if (!inside(g.x, g.z)) continue;
      g.mood = 0;
      this.think(g, 'slide', where);
      g.hurtFor = 0;
      this.unhook(g);
      this.depart(g);
      n++;
    }
    return n;
  }

  /** Take a guest out of whatever queue or carrier holds them. */
  private unhook(g: Guest): void {
    if (g.state === GuestState.Bus) {
      const q = this.busQueue[g.busFrom];
      const i = q ? q.indexOf(g) : -1;
      if (i >= 0) q.splice(i, 1);
      const b = this.buses[g.bus];
      const j = b ? b.aboard.indexOf(g) : -1;
      if (j >= 0) b.aboard.splice(j, 1);
      g.bus = -1;
    }
    g.toBus = false;
    if (g.state === GuestState.Eat && g.hut) {
      this.leaveTable(g);
      g.pose = POSE.stand;
    }
    if (g.at) this.comeOut(g, false);
    const lr = g.lift;
    if (!lr) return;
    if (g.state === GuestState.Queue) {
      const q = (g.down ? lr.qDown : lr.qUp)[g.station];
      const i = q.indexOf(g);
      if (i >= 0) {
        q.splice(i, 1);
        for (let j = i; j < q.length; j++) q[j].slot = j;
      }
    } else if (g.state === GuestState.Ride && g.carrier >= 0) {
      const ab = lr.aboard[g.carrier];
      const i = ab.indexOf(g);
      if (i >= 0) {
        ab.splice(i, 1);
        lr.riders--;
      }
    }
    g.lift = null;
    g.carrier = -1;
  }

  // ---------------------------------------------------------------------------------------
  // lifts

  private runLift(lr: LiftRun, h: number): void {
    const L = lr.lift;
    const running = L.status === 'running';
    // after hours a lift keeps turning only to bring the last people home
    const wanted = running && ((this.liftsOpen && (!this.evening || lr.evening)) || lr.queued > 0);
    const want = wanted || lr.riders > 0 ? 1 : 0;
    lr.pace += (want - lr.pace) * Math.min(1, h * 0.9);
    if (Math.abs(want - lr.pace) < 0.003) lr.pace = want;
    lr.stopped = running ? 0 : lr.stopped + h;
    for (let i = 0; i < L.sections.length; i++) lr.secStopped[i] = L.sections[i].status === 'running' ? 0 : (lr.secStopped[i] ?? 0) + h;
    L.load = lr.riders / Math.max(1, lr.seatsUp);
    if (lr.pace <= 0) return;
    const t0 = lr.travel;
    lr.travel += lr.speed * lr.pace * h;
    const last = L.stations.length - 1;
    const sp = lr.sp;
    const cross = (a: number, station: number, down: boolean) => {
      const c0 = Math.floor((t0 - a) / sp);
      const c1 = Math.floor((lr.travel - a) / sp);
      for (let c = c0 + 1; c <= c1; c++) {
        const k = (((-c) % lr.n) + lr.n) % lr.n;
        this.carrierAt(lr, k, station, down, running);
      }
    };
    for (let i = 0; i <= last; i++) cross(lr.line.stationAt[i], i, false);
    if (lr.down) for (let i = 1; i < last; i++) cross(lr.total * 2 - lr.line.stationAt[i], i, true);
  }

  /** A carrier comes through a station: people get off, people get on. */
  private carrierAt(lr: LiftRun, k: number, station: number, down: boolean, running: boolean): void {
    const L = lr.lift;
    const last = L.stations.length - 1;
    const ab = lr.aboard[k];
    const ends = !down && (station === 0 || station === last);
    for (let j = ab.length - 1; j >= 0; j--) {
      const g = ab[j];
      if (!ends && !(g.dest === station && g.down === down)) continue;
      ab.splice(j, 1);
      lr.riders--;
      this.alight(g, lr, ends ? station : g.dest);
    }
    if (!running) return;
    // at the top a cabin turns round and takes people down
    const goingDown = down || station === last;
    if (goingDown && !lr.down) return;
    const q = (goingDown ? lr.qDown : lr.qUp)[station];
    if (!q.length) return;
    let took = 0;
    // on the way down a chair is not filled: people sit with their skis on and a seat between them
    const room = goingDown ? lr.seatsDown : lr.type.seats;
    // (where a stretch of the line stands still, those bound across it stay in the queue: move them behind the rest)
    if (L.sections.length > 1 && L.sections.some((s) => s.status !== 'running')) q.sort((a, b) => Number(!lr.runs(station, a.dest)) - Number(!lr.runs(station, b.dest)));
    while (q.length > took && ab.length < room) {
      if (!lr.runs(station, q[took].dest)) break;
      const g = q[took++];
      g.state = GuestState.Ride;
      g.carrier = k;
      g.pose = POSE.stand;
      ab.push(g);
      lr.riders++;
      lr.ridesToday++;
      if (goingDown) lr.downToday++;
      lr.waitSum += g.wait;
      lr.waitN++;
      lr.waitNow += (g.wait - lr.waitNow) * 0.08;
      g.rides++;
      this.today.rides++;
      if (g.board && lr.type.family === 'drag') {
        g.mood -= 1.2;
        if (this.rnd() < 0.2) this.think(g, 'tbar', L.name);
      }
      if (addLeg(g.legs, L.id, station, g.wait, this.clock.time)) g.passedLegs = Math.max(0, g.passedLegs - 1);
      g.rethought = 0;
      g.afoot = 0;
    }
    if (took) {
      q.splice(0, took);
      for (let j = 0; j < q.length; j++) q[j].slot = j;
    }
  }

  private alight(g: Guest, lr: LiftRun, station: number): void {
    const L = lr.lift;
    const st = L.stations[station];
    const last = L.stations.length - 1;
    // set down beside the station, on the side the runs leave from
    const { ux, uz } = lr.axis(station);
    const side = lr.xSide[station] * (lr.clear + 1 + (g.id % 4) * 1.5);
    const ahead = (onSnow(L.type) ? 3 : station === last ? 3 : -4) + (g.id % 3) * 1.6;
    g.x = st.x + ux * ahead - uz * side;
    g.z = st.z + uz * ahead + ux * side;
    g.hx = -uz * lr.xSide[station];
    g.hz = ux * lr.xSide[station];
    void last;
    g.rx = g.x;
    g.rz = g.z;
    g.ry = NaN;
    g.lift = null;
    g.carrier = -1;
    g.node = this.net.stationNode(L, station);
    g.lastNode = -1;
    g.lastWalk = false;
    g.speed = 0;
    g.state = GuestState.Decide;
  }

  /** Where the `slot`-th person in a station's queue stands: in lanes beside the station, the head level with where the carriers leave. */
  slotPos(lr: LiftRun, station: number, down: boolean, slot: number, out: { x: number; z: number; hx: number; hz: number }): void {
    const L = lr.lift;
    const st = L.stations[station];
    const { ux, uz } = lr.axis(station);
    // as many abreast as a chair seats (a cabin's doors take five at a time); a long queue stands
    // in pens side by side, as the mazes at a busy station do, so that its length can be seen
    const lanes = queueLanes(L.type);
    const shown = Math.min(slot, lanes * QUEUE_ROWS * QUEUE_PENS - 1);
    const pen = Math.floor(shown / (lanes * QUEUE_ROWS));
    const inPen = shown - pen * lanes * QUEUE_ROWS;
    const row = Math.floor(inPen / lanes);
    const col = inPen % lanes;
    // people going down queue on the other side from those going up
    const side = lr.qSide[station] * (down && station !== L.stations.length - 1 ? -1 : 1);
    const lat = side * (lr.clear + 0.6 + col * 1.7 + pen * (lanes * 1.7 + 1.6));
    const along = (down ? -1 : 1) * (1.5 - row * 2.5 - (pen ? 3 : 0));
    out.x = st.x + ux * along - uz * lat;
    out.z = st.z + uz * along + ux * lat;
    // people face the way they are about to be carried
    out.hx = down ? -ux : ux;
    out.hz = down ? -uz : uz;
  }

  private static readonly P = { x: 0, z: 0, hx: 0, hz: 1 };

  private queue(g: Guest, h: number): void {
    const lr = g.lift!;
    g.wait += h;
    g.queued += h;
    const P = People.P;
    this.slotPos(lr, g.station, g.down, g.slot, P);
    g.x = P.x;
    g.z = P.z;
    g.hx = P.hx;
    g.hz = P.hz;
    g.pose = POSE.stand;
    g.speed = 0;
    // a few minutes are part of the day; after that it grates
    if (g.wait > 150) g.mood -= h * (g.wait > 480 ? 0.03 : 0.014);
    if (g.wait > 300 && g.wait - h <= 300) this.think(g, 'queue', lr.lift.name);
    // the lift, or the stretch of it they want, has stood still a while: look for something else
    const still = lr.blocked(g.station, g.dest);
    if (still > 40 || (!this.liftsOpen && !g.goingHome)) {
      if (still > 40) {
        this.think(g, 'closed', lr.lift.name);
        g.mood -= 4;
      }
      // They step out of the queue where they stand: at the station they were waiting at, with no plan
      // left. (Joining a queue files someone under the place the ride leads to. Left there, they chose
      // their next thing as if they had ridden, and set off for it on foot: from the bottom station
      // straight up the mountain, in a line.)
      const at = this.net.stationNode(lr.lift, g.station);
      this.unhook(g);
      g.node = at;
      g.path.length = 0;
      g.state = GuestState.Decide;
      g.lastNode = -1;
    }
  }

  // ---------------------------------------------------------------------------------------
  // choosing

  /** scratch for choosing: what can be done from here, and how far the walk to it is */
  private acts: { e: NetEdge; walk: number; node: number; u: number; nest: number; turn: number }[] = [];
  /** for checks: called with what a guest has to choose from and what each is worth to them (NaN: not for them), before they choose */
  probe: ((g: Guest, acts: readonly { e: NetEdge; walk: number; u: number }[]) => void) | null = null;
  private via: (NetEdge | null)[] = [];
  private wtime: number[] = [];
  private stamp: number[] = [];
  private gen = 0;

  /** Everything a guest could do next: the runs and lifts within a walk of where they stand. */
  private gather(start: number): void {
    const net = this.net;
    const gen = ++this.gen;
    const acts = this.acts;
    acts.length = 0;
    const queue = [start];
    this.stamp[start] = gen;
    this.via[start] = null;
    this.wtime[start] = 0;
    for (let q = 0; q < queue.length; q++) {
      const n = queue[q];
      for (const e of net.nodes[n].out) {
        if (e.kind !== 'walk') {
          // a stretch without snow is roped off
          if (!e.shut) acts.push({ e, walk: this.wtime[n], node: n, u: 0, nest: 1, turn: 0 });
          continue;
        }
        if (this.stamp[e.to] === gen) continue;
        this.stamp[e.to] = gen;
        this.via[e.to] = e;
        this.wtime[e.to] = this.wtime[n] + e.time;
        queue.push(e.to);
      }
    }
  }

  /** The walk from where the guest stands to `node`, then `then`, as the steps still to take. */
  private route(g: Guest, node: number, then: NetEdge | null): void {
    const path = g.path;
    path.length = 0;
    if (then) path.push(then);
    for (let n = node; this.via[n]; n = this.via[n]!.from) path.push(this.via[n]!);
  }

  private choose(g: Guest): void {
    const net = this.net;
    const now = this.clock.time;
    const k = g.skill;
    if (!net.gates[g.gate]) g.gate = 0;
    /** where the car stands: the way in they came by */
    const mine = net.gates[g.gate].node;
    if (!net.nodes[g.node]) g.node = mine;
    // someone on a bike keeps to the bike trails, and has a way home of their own by them
    if (g.bike && (!net.bike || (!isFinite(net.bike.homes[g.gate][k][g.node]) && isFinite(tablesOf(net, FEET).homes[g.gate][k][g.node])))) {
      // nothing left to ride from here (the trail was changed under them): they get off and push, as walkers go
      g.bike = false;
      g.kind = FEET;
    }
    if (g.kind === XC && (!net.xc || !isFinite(net.xc.homes[g.gate][k][g.node]))) {
      // the tracks are gone from under them (the trail was shut, or given another use): skis off, and out by the road
      this.leave(g);
      return;
    }
    const T: Tables = tablesOf(net, g.kind);
    const mode = g.kind;
    const skier = g.kind === SKI;
    const home = T.homes[g.gate][k];
    /** the same with the lifts as they stand this minute: a ride that is not carrying is no way home */
    const homeNow = this.homeAsIs(g.kind, g.gate, k, home);
    // a plan in hand: carry on with it while it still holds
    if (g.path.length) {
      const e = g.path[g.path.length - 1];
      let ok = e.from === g.node;
      if (ok && e.kind === 'lift') {
        const lr = this.lifts.get(e.lift!.id);
        ok = !!lr && lr.runs(e.s0, e.s1) && (this.liftsOpen || g.goingHome);
        // at the foot of the lift they see its queue: if it is a good deal longer than it was when they set off for it
        // (they chose from the village, minutes away), they look round for something better before joining it
        if (ok && !g.goingHome && g.rethought < 2) {
          const w = lr!.waitSeen(e.s0, e.s1 < e.s0);
          if (w > 75 && w > g.planWait + 45) {
            ok = false;
            g.rethought++;
          }
        }
      }
      if (ok) {
        g.path.pop();
        this.take(g, e);
        return;
      }
      g.path.length = 0;
    }
    const closing = !this.liftsOpen && this.clock.hour >= CLOSE_HOUR;
    // (time to go: reckoned by the way that is there now, on foot where the lift down stands, so that they set off in time for it)
    if (!g.goingHome && (closing || g.mood < 14 || g.hunger > 1.5 || g.cold > 1.15 || now + (isFinite(homeNow[g.node]) ? homeNow[g.node] : home[g.node]) * 1.2 + 100 >= g.leaveAt)) g.goingHome = true;
    // (where nothing is walked, someone on foot who has had the look and the table they rode up for goes down again)
    if (!g.goingHome && g.kind === FEET && net.strollOnly && g.sights >= g.want) g.goingHome = true;
    if (g.goingHome && g.node === mine) {
      // the day is over, the village is not: the baths, the rink, the coaster by the car park
      if (g.mood > 30 && this.clock.hour < 18.3 && !g.evening) {
        this.gather(g.node);
        for (const a of this.acts) {
          const b = a.e.kind === 'see' ? a.e.hut : null;
          if (!b || a.walk > 300 || !this.goesIn(g, b, a.walk, a.e.time)) continue;
          g.stuck = 0;
          this.route(g, a.node, a.e);
          this.take(g, g.path.pop()!);
          return;
        }
      }
      // and a bite or a glass at a villager's table before the drive home
      if (!g.strolled) {
        g.strolled = true;
        if (g.mood > 30 && g.cold < 1.15 && this.clock.hour < 18.3) {
          this.gather(g.node);
          for (const a of this.acts) {
            const b = a.e.kind === 'eat' ? a.e.hut! : null;
            if (!b || !b.owner || !b.open || a.walk > 260) continue;
            const t = BUILDING_TYPES[b.kind];
            if (this.mealPrice(b) > g.budget || (this.eating.get(b.id) ?? 0) >= seatsOf(b)) continue;
            if (this.rnd() > (t.drink ? 0.3 : 0.1 + Math.max(0, g.hunger - 0.4) * 0.5)) continue;
            g.stuck = 0;
            this.route(g, a.node, a.e);
            this.take(g, g.path.pop()!);
            return;
          }
        }
      }
      this.leave(g);
      return;
    }
    if (!isFinite(home[g.node])) {
      // no way down that they can ski: wait for the patrol
      if (g.stuck > 240) this.rescue(g, this.placeName(g));
      else {
        g.state = GuestState.Wait;
        g.timer = 30;
        g.pose = POSE.stand;
      }
      return;
    }
    this.gather(g.node);
    const acts = this.acts;
    if (!g.goingHome) {
      const appeal = T.appeal[k];
      // what lies ahead with the queues as they stand: a long queue at the foot of a run takes from what the run is worth
      // (nobody queues on a cross-country track: what lies ahead there is what the tables say)
      const now_ = g.kind === XC ? undefined : (g.kind === BIKE ? this.aheadBike : g.kind === FEET ? this.aheadFoot : this.ahead)[k];
      const worth = now_ && now_.length === net.nodes.length ? now_ : appeal;
      // (the way to lunch leaves out the places that are full, once any is)
      const lunch = g.hunger > 0.8 && !g.bike ? this.lunchRoom(g.kind)[k] : T.food[k];
      const hungry = isFinite(lunch[g.node]) ? Math.max(0, g.hunger - 0.88) * 5 : 0;
      /** a place they would have eaten at has no table left */
      let fullSeen: Building | null = null;
      /** how many places to eat within a walk have a table free */
      let rooms = 0;
      if (g.hunger >= 0.5) {
        for (const a of acts) {
          if (a.e.kind !== 'eat') continue;
          const t = BUILDING_TYPES[a.e.hut!.kind];
          if (a.e.hut!.open && !t.drink && this.tablesTaken(a) < seatsOf(a.e.hut!)) rooms++;
        }
      }
      const see = T.sight[k];
      const lure = T.lure[k];
      const luring = mode === FEET && !!lure && lure.length === net.nodes.length && g.sights < g.want;
      const drawn = g.curious && !g.sawVillage && see && isFinite(see[g.node]) ? 0.7 : 0;
      let best = -Infinity;
      let n = 0;
      /** how many of the things they could do are runs the owner has shut */
      let softs = 0;
      /** and how many are a walk with the skis on the shoulder */
      let trudges = 0;
      /** a lift they would have taken is standing still */
      let halted: Lift | null = null;
      /** a lift they would have taken is beyond what a beginners' ticket is good for */
      let barred = false;
      /** the lift that would have been worth most but for its queue, and what it would have been worth */
      let shy: (typeof acts)[number] | null = null;
      let shyWorth = -Infinity;
      /** a table they would stop at for the sunset */
      let duskAt: (typeof acts)[number] | null = null;
      for (const a of acts) {
        const e = a.e;
        a.u = NaN;
        a.turn = 0;
        /** how long it takes, and where it leaves them */
        let took = timeOf(e, k);
        let ends = e.to;
        let pain = 0;
        /** seconds standing in a queue before it begins: time like any other */
        let lag = 0;
        if ((e.who && !(e.who & mode)) || !isFinite(home[e.to])) continue;
        let u: number;
        if (e.kind === 'eat') {
          const b = e.hut!;
          const t = BUILDING_TYPES[b.kind];
          // on a clear evening a table that looks west is somewhere to stop for the last hour, hungry or not
          const dusk = b.open && !t.drink && this.stopsForSunset(g, b);
          if ((g.hunger < 0.5 && !dusk) || !b.open || t.drink) continue;
          const price = this.mealPrice(b);
          if (price > g.budget && !dusk) continue;
          const taken = this.tablesTaken(a);
          if (taken >= seatsOf(b)) {
            if (g.hunger > 0.85) fullSeen = b;
            continue;
          }
          // the hungrier, the less they mind the detour; a sunny terrace pulls, a dear menu puts off;
          // someone who wants lunch now does not ski past a free table
          // and so does a view, most of all on a day when it can be seen
          u = 3.6 * (g.hunger - 0.42) + Math.max(0, g.hunger - 0.9) * 8 + [0.25, 0, -0.35][b.price] + this.conditions.sunny * 0.3 + this.conditions.cold * 1.2 * g.cold + 0.55 * viewBonus(b.view) * (0.35 + 0.65 * this.conditions.sunny) * (1 - this.conditions.murk);
          // with another place to go to, a terrace that is filling up puts people off: the last tables are the ones by
          // the door and the wait for the food is long (where it is the only place, they take what there is)
          if (rooms > 1) u -= Math.max(0, taken / seatsOf(b) - 0.6) * 1.4;
          if (dusk) {
            u = Math.max(u, 2.1);
            duskAt = a;
          }
        } else if (e.kind === 'see') {
          if (now + a.walk + e.time + home[e.to] * 1.2 + 60 > g.leaveAt) continue;
          if (e.hut) {
            // something to see or do on the way: once, by those it is for, with time in hand
            if (!this.goesIn(g, e.hut, a.walk, e.time)) continue;
            u = 2.3 - this.conditions.rain * 0.4;
          } else {
            // a look round the village on the mountain: once, by those who came meaning to
            if (!drawn) continue;
            u = 2.3 + this.conditions.sunny * 0.5 - this.conditions.rain * 0.7 - this.conditions.cold * 0.4 * g.cold;
          }
        } else if (e.kind === 'run') {
          /** a path, to someone who came to ski: walked with the skis on the shoulder */
          const carried = skier && (e.who !== SKI || e.carry >= 0.5);
          if (e.cls > k + 1 && !carried) continue;
          // nobody shuffles over to a scrap of piste that only leads back to where they stand
          // (a minute's walk away at most: the far end of a nursery slope is not "where they stand")
          if (a.walk > 0 && this.stamp[e.to] === this.gen && this.wtime[e.to] < 60) continue;
          // Nor does anybody who came to ski walk up beside a piste to ski its last stretch down to a place they could have
          // walked straight to sooner: from the car park to the middle of a run, skis on, and down to the lift next to the car park.
          // (Uphill in ski boots counts double, and has to be worth a minute more.)
          if (skier && a.walk > 0 && this.stamp[e.to] === this.gen) {
            const from = net.nodes[a.node];
            const climbs = this.resort.world.heightAt(from.x, from.z) > this.resort.world.heightAt(g.x, g.z) + 3;
            if (this.wtime[e.to] <= a.walk * (climbs ? 2 : 1) + timeOf(e, k) + (climbs ? 60 : 0)) continue;
          }
          const run = e.run!;
          if (carried) {
            // only to get somewhere: down to a lift, to a table, home
            trudges++;
            u = -0.3 - timeOf(e, k) / 240;
          } else if (!skier) {
            // not a long walk that would end after dark: on foot, out along it as far as there is time for, and back
            if (now + a.walk + timeOf(e, k) + home[e.to] > g.leaveAt + 900) {
              if (g.kind !== FEET || g.bike || !run.trail || g.trod.has(stretchOf(e))) continue;
              const back = backAlong(net, e);
              if (!back) continue;
              const whole = timeOf(e, k) + timeOf(back, k);
              const free = Math.min(g.leaveAt - now - a.walk - home[e.from] * 1.2 - 120, SECONDS_PER_HOUR * (1 + 1.5 * ((g.id * 0.7548776662) % 1)));
              if (free < SECONDS_PER_HOUR / 2) continue;
              a.turn = Math.min(0.9, free / whole) * e.length;
              took = (a.turn / e.length) * whole;
              ends = e.from;
            }
            // (a path with a view is the one to take)
            if (g.kind === XC) {
              // a track to ski: out along it, and gladly on to where it leads; the way back comes of itself
              u = trackLiking(k, e.cls) * stretchWorth(e) * (1 + 0.5 * (run.scenery - 0.3)) * (1 - 0.5 * this.conditions.rain) + (g.seen.has(run.id) ? -0.2 : 0.3);
              if (e.to === g.lastNode) u -= 0.6;
            } else if (g.bike) {
              // a trail to ride: as a skier takes a piste, and gladly more than once
              u = liking(k, e.cls) * stretchWorth(e) * 1.3 * (1 - 0.5 * this.conditions.rain) + (g.seen.has(run.id) ? -0.1 : 0.3);
            } else {
              u = hikeLiking(k, e.cls) * stretchWorth(e) * (a.turn ? Math.min(1, (a.turn * 1.5) / e.length) : 1) * (1 + 0.7 * (run.scenery - 0.3)) * (1 - 0.6 * this.conditions.rain);
              // Nobody walks the same stretch over and over: it is walked again only to get somewhere. A new one
              // pulls, and most of all the one that goes on from where they are: a path once begun is walked on,
              // not left at the first crossing for the scrap of another.
              if (g.trod.has(stretchOf(e))) u = -1.2;
              else {
                u += 0.25 * Math.min(1, e.length / 300);
                if (run.id === g.lastRun && a.walk === 0 && e.to !== g.lastNode) u += 0.6;
              }
              // a view where the trail ends is somewhere to walk out to, once
              if (e.vista > 0 && !a.turn && !g.looked.has(e.to)) u += 0.9 * e.vista * (0.4 + 0.6 * this.conditions.sunny);
              // (nobody turns on their heel in the middle of a path to walk back the way they came)
              if (e.to === g.lastNode) u -= 0.8;
            }
          } else {
            u = this.liking(g, e) * stretchWorth(e);
            // (on a board, what is too flat to glide over is pushed along with one foot out)
            if (g.board && e.flat > 0) u -= Math.min(1.2, e.flat / BOARD_FLAT_M);
            // (part of it bare and walked: worth that much less, and the walk is a walk)
            if (e.carry > 0) u = u * (1 - e.carry) - e.carry * 1.2;
            // a run not yet skied today pulls; one skied over and over palls, which is what sends people on to the next lift
            if (e.ahead <= k) u += FRESH * (0.5 - this.wear(g, run));
            // and it leads to a lift: to runs still new to them, or to ones they have had enough of
            u += later(timeOf(e, k)) * this.freshAhead(g, e.to);
          }
          // a run the owner has shut: only someone with nothing else to take goes down it
          if (e.soft) {
            u -= 6;
            softs++;
          }
          // a packed piste puts people off
          const dens = (this.runNow.get(run.id) ?? 0) / Math.max(1, run.length * run.width);
          if (dens > 0.004) u -= Math.min(0.6, (dens - 0.004) * 120);
          // (a long queue at its foot does too: that is in what lies ahead of it, which is reckoned with the queues as they stand)
        } else if (e.kind === 'bus') {
          // the ski bus to another way in: for what lies there, not for the ride, and not straight back
          if (g.rodeBus || !this.busLine || this.evening) continue;
          if (now + a.walk + e.time + home[e.to] * 1.2 + 60 > g.leaveAt) continue;
          u = -0.35 - e.time / 1500;
        } else {
          const lr = this.lifts.get(e.lift!.id);
          if (!lr || !this.liftsOpen || (this.evening && !lr.evening)) continue;
          // nobody gets off at a station where there is nothing but the lift they came on
          if (!net.nodes[e.to].out.some((x) => x.kind !== 'lift' || x.lift !== e.lift)) continue;
          // nor rides up to where the only runs are ones the owner has shut
          if (appeal[e.to] <= 1e-6 && this.softAt(e.to)) continue;
          // nor, in winter, to where nothing lies ahead for them as things stand (every run they could take from there
          // roped off or shut, the lift not carrying down), unless a table or the village on the mountain is that way
          if (skier && worth !== appeal && this.pointless(k, e) && !(hungry > 0 && timeOf(e, k) + a.walk + lunch[e.to] < lunch[g.node] + 90) && !(drawn > 0 && timeOf(e, k) + a.walk + see[e.to] < see[g.node] - 1)) continue;
          const wait = lr.waitFor(e.s0, e.s1 < e.s0);
          // not if it leaves no time to get back down
          if (now + a.walk + wait + e.time + home[e.to] * 1.2 + 60 > g.leaveAt) continue;
          if (!lr.runs(e.s0, e.s1)) {
            halted = lr.lift;
            continue;
          }
          // a beginners' ticket is good on the nursery lifts and no further
          if (g.nursery && lr.type.family !== 'drag') {
            barred = true;
            continue;
          }
          pain = queuePain(wait);
          lag = wait;
          u = -0.08 - e.time / 3000 - pain;
          // a lift is worth what the runs at its top are: more while they are new, less once they have been skied to death
          if (skier) u += FRESH_LIFT * (0.5 - this.wearAbove(g, e.to));
          // nobody who came to ski sits on a chair going down while there is a piste to take instead
          if (skier && e.s1 < e.s0 && lr.type.family === 'chair') u -= CHAIR_DOWN_RELUCTANCE;
          // a drag lift with a board between the legs: taken where there is nothing better
          if (g.board && lr.type.family === 'drag') u -= BOARD_DRAG;
          // nor one from whose top every run of theirs begins with a push along the level
          if (g.board && e.s1 > e.s0) u -= BOARD_AHEAD * this.flatAbove(k, e.to);
        }
        // (what lies beyond a stretch they have walked is for the most part what they have had already: the tables do not know that)
        const had = mode === FEET && e.kind === 'run' && !g.bike && g.trod.has(stretchOf(e));
        u += later(took + a.walk + lag) * worth[ends] * (had ? 0.4 : 1) - a.walk / 600;
        // someone on foot who has not yet had their fill of looking leans toward what there is to see
        if (luring && e.kind !== 'see') u += later(timeOf(e, k) + a.walk + lag) * lure[e.to];
        // someone who wants lunch leans toward whatever brings a table nearer
        if (hungry > 0 && e.kind !== 'eat' && timeOf(e, k) + a.walk + lunch[e.to] < lunch[g.node] + 90) u += hungry;
        // and someone who came to see the village on the mountain, toward whatever brings it nearer
        if (drawn > 0 && e.kind !== 'see' && e.kind !== 'eat' && timeOf(e, k) + a.walk + see[e.to] < see[g.node] - 1) u += drawn;
        a.u = u;
        n++;
        if (u > best) best = u;
        if (pain > 0.2 && u + pain > shyWorth) {
          shyWorth = u + pain;
          shy = a;
        }
      }
      // a lift with several stations above is one way up, not one for each of them: they share its chance
      if (n > 1) {
        let nested = false;
        for (const a of acts) {
          if (isNaN(a.u) || a.e.kind !== 'lift') continue;
          let same = 0;
          for (const b of acts) if (!isNaN(b.u) && b.e.kind === 'lift' && b.e.lift === a.e.lift && b.e.from === a.e.from) same++;
          a.nest = same;
          if (same > 1) nested = true;
        }
        if (nested) {
          best = -Infinity;
          for (const a of acts) {
            if (isNaN(a.u)) continue;
            if (a.e.kind === 'lift' && a.nest > 1) a.u -= 0.25 * Math.log(a.nest);
            if (a.u > best) best = a.u;
          }
        }
      }
      // (it counts when, with nobody in the queue, that lift would have been the thing to do)
      if (shy && shyWorth <= best) shy = null;
      // with nothing left to do but a shut run, someone who is as good as back at the car calls it a day:
      // the rope is ducked under only by those who have no other way down
      if (n && n === softs && home[g.node] < 300) n = 0;
      // and with nothing left to do but a long walk down a bare slope with the skis (no time for another ride up,
      // say), the skiing is over for the day: they go home the quickest way, which may well be the lift down.
      // (A short walk across bare ground to a lift with snow at its top is another matter.)
      if (n && n === trudges && best < -1.5) n = 0;
      if (n) {
        this.probe?.(g, acts);
        let sum = 0;
        for (const a of acts) if (!isNaN(a.u)) sum += a.u = Math.exp((a.u - best) / 0.25);
        let r = this.rnd() * sum;
        let pick = acts[0];
        for (const a of acts) {
          if (isNaN(a.u)) continue;
          pick = a;
          r -= a.u;
          if (r < 0) break;
        }
        // someone on foot with nothing left but what they have walked already has had their walk: home, or to the
        // table first if they are about to be hungry (that comes before this, being worth more)
        if (mode === FEET && !g.bike && pick.e.kind === 'run' && g.again >= WALKED_OUT && g.trod.has(stretchOf(pick.e))) {
          g.goingHome = true;
          this.choose(g);
          return;
        }
        g.turnOn = pick.turn ? pick.e : null;
        g.turnAt = pick.turn;
        if (shy && pick !== shy && !(pick.e.kind === 'lift' && pick.e.lift === shy.e.lift)) this.wishToday.shy(shy.e.lift!.id);
        if (pick.e.kind === 'lift') {
          g.planWait = this.lifts.get(pick.e.lift!.id)?.waitFor(pick.e.s0, pick.e.s1 < pick.e.s0) ?? 0;
          // what the ride is for: a table it brings nearer, the village it brings nearer, or what lies at its top
          const reach = timeOf(pick.e, k) + pick.walk;
          if (hungry > 0 && reach + lunch[pick.e.to] < lunch[g.node] + 90) this.heading(g, Motive.Eat, lunch[g.node]);
          else if (drawn > 0 && reach + see[pick.e.to] < see[g.node] - 1) this.heading(g, Motive.Village, see[g.node]);
          else this.heading(g, Motive.Ski);
        }
        if (fullSeen && pick.e.kind !== 'eat') this.foundFull(g, fullSeen, lunch[g.node]);
        if (pick === duskAt) {
          // (they mean to sit until the sun is down: the way home can wait)
          g.forSunset = true;
          g.leaveAt = Math.max(g.leaveAt, now + 5 * SECONDS_PER_HOUR);
        }
        // a table chosen from a distance is spoken for from now
        if (pick.e.kind === 'eat' && pick.walk > 20) this.bound.set(pick.e.hut!.id, (this.bound.get(pick.e.hut!.id) ?? 0) + 1);
        g.stuck = 0;
        this.route(g, pick.node, pick.e);
        this.take(g, g.path.pop()!);
        return;
      }
      if (barred && g.nursery) {
        // the nursery slope has no more to give: the full pass is bought for the difference, and the mountain is theirs
        g.nursery = false;
        this.onUpgrade?.(g);
        return;
      }
      if (fullSeen) g.turnedAway = true;
      if (halted && g.stuck < 200 && !closing) {
        // the lift they want is standing still: hang about by it for a while in case it starts
        if (this.toStandingLift(g, home, k, halted)) return;
        g.state = GuestState.Wait;
        g.timer = 25;
        g.pose = POSE.stand;
        return;
      }
      if (halted) {
        g.mood -= 12;
        this.think(g, 'closed', halted.name);
      }
      g.goingHome = true;
      if (g.node === mine) {
        this.leave(g);
        return;
      }
    }
    // on the way home, past the baths or the rink: what people who came to ski keep for when the skiing is over
    if (g.mood > 30 && !g.evening && g.node !== mine) {
      for (const a of acts) {
        const b = a.e.kind === 'see' ? a.e.hut : null;
        if (!b || a.walk > 220 || !SIGHTS[b.kind]?.after || !this.goesIn(g, b, a.walk, a.e.time)) continue;
        g.stuck = 0;
        this.route(g, a.node, a.e);
        this.take(g, g.path.pop()!);
        return;
      }
    }
    // on the way home, past a bar with music: one for the road, unless the day went badly or the purse is empty
    if (!g.drank && g.mood > 30 && g.cold < 1.15) {
      for (const a of acts) {
        const b = a.e.kind === 'eat' ? a.e.hut! : null;
        if (!b || !b.open || !BUILDING_TYPES[b.kind].drink || a.walk > 150) continue;
        if (this.mealPrice(b) > g.budget || (this.eating.get(b.id) ?? 0) >= seatsOf(b)) continue;
        g.drank = true;
        // not everyone stops: more of them at a cheap bar, on a good day, in the sun
        if (this.rnd() > 0.42 + [0.12, 0, -0.14][b.price] + (g.mood - 60) / 200 + this.conditions.sunny * 0.08) break;
        g.stuck = 0;
        this.route(g, a.node, a.e);
        this.take(g, g.path.pop()!);
        return;
      }
    }
    // the quickest way back to the village: on foot if it is within a walk, else by run or lift.
    // With a lift standing it is looked for twice: first by the ways that are there this minute
    // (whoever can walk or ski down without that lift does), and only then by the lift that stands,
    // toward it and no further, to be there when it starts.
    // (A run the owner has shut is taken only when there is no other way: the later looks.)
    let bestT = this.stamp[mine] === this.gen ? this.wtime[mine] : Infinity;
    let pick: (typeof acts)[number] | null = null;
    const looks = homeNow === home ? 2 : 4;
    // (on foot the queue for the ride down is part of every way that leads to it. Reckoned only for whoever stands
    // before the lift, it made each path away from there look quicker, and from its end the way back: round and round)
    const queued = g.kind === FEET || g.kind === BIKE ? this.homeQueued(g.kind, g.gate, k) : null;
    for (let pass = 0; pass < looks && !pick && !isFinite(bestT); pass++) {
      const roped = pass < looks / 2;
      /** this look counts on a lift that is not carrying */
      const hoping = looks === 4 && pass % 2 === 1;
      const way = hoping ? home : queued ?? homeNow;
      for (const a of acts) {
        const e = a.e;
        if ((e.who && !(e.who & mode)) || !isFinite(way[e.to])) continue;
        let t = a.walk + timeOf(e, k) + way[e.to];
        if (e.kind === 'eat' || e.kind === 'see') continue;
        if (e.kind === 'run') {
          if (e.cls > k + 1 || (e.soft && roped)) continue;
          // nobody walks over to a stretch that only leads back to where they stand
          if (a.walk > 0 && this.stamp[e.to] === this.gen && this.wtime[e.to] < 60) continue;
          // and counting on a lift that stands, a stretch is taken only if it brings them nearer to it:
          // not out along a path and back again, round and round, until it turns
          if (hoping && !(home[e.to] < home[g.node] - 1)) continue;
          if (e.cls > k) t += timeOf(e, k);
        } else if (e.kind === 'bus') {
          // (its time already holds the wait at the stop)
          if (!this.busLine) continue;
        } else {
          const lr = this.lifts.get(e.lift!.id);
          if (!lr || !lr.runs(e.s0, e.s1)) continue;
          t += lr.waitFor(e.s0, e.s1 < e.s0) + 60;
        }
        if (t < bestT) {
          bestT = t;
          pick = a;
        }
      }
    }
    if (pick && pick.e.kind === 'lift') this.heading(g, Motive.Home);
    if (pick) this.route(g, pick.node, pick.e);
    else if (isFinite(bestT)) this.route(g, mine, null);
    else {
      if (g.stuck > 300) {
        this.rescue(g, this.placeName(g));
        return;
      }
      // nothing to be done but wait: by the lift that would take them home, if one stands within a walk
      if (homeNow !== home && this.toStandingLift(g, home, k, null)) return;
      g.state = GuestState.Wait;
      g.timer = 20;
      g.pose = POSE.stand;
      return;
    }
    g.stuck = 0;
    this.take(g, g.path.pop()!);
  }

  /**
   * Nothing to be done but wait for a lift that stands (`only`, or else whichever would take them
   * home soonest): they go and stand by it, each on a spot of their own beside the station, where
   * the owner sees a crowd and what it is waiting for. (Left where they were, a hundred people stood
   * on the one point by a hut's door and looked like one.) Called after the choices have been
   * gathered. Returns whether they have set off for their spot: false if they stand on it, or if no
   * such lift is within a walk.
   */
  private toStandingLift(g: Guest, home: Float32Array, k: number, only: Lift | null): boolean {
    let best: (typeof this.acts)[number] | null = null;
    let bestT = Infinity;
    for (const a of this.acts) {
      const e = a.e;
      if (e.kind !== 'lift' || (only && e.lift !== only) || (e.who && !(e.who & g.kind)) || !isFinite(home[e.to])) continue;
      const lr = this.lifts.get(e.lift!.id);
      if (!lr || lr.runs(e.s0, e.s1)) continue;
      const t = a.walk + timeOf(e, k) + home[e.to];
      if (t < bestT) {
        bestT = t;
        best = a;
      }
    }
    if (!best) return false;
    const e = best.e;
    const L = e.lift!;
    const lr = this.lifts.get(L.id)!;
    const st = L.stations[e.s0];
    const { ux, uz } = lr.axis(e.s0);
    const down = e.s1 < e.s0;
    // beside the station, on the side its queue forms: a loose round of people, not lanes
    const side = lr.qSide[e.s0] * (down && e.s0 !== L.stations.length - 1 ? -1 : 1);
    // (each on a spot of their own, the same every time they look up: two numbers that share no rhythm, so the round fills evenly)
    const r = WAIT_ROUND * Math.sqrt((g.id * 0.7548776662) % 1);
    const turn = ((g.id * 0.569840291) % 1) * Math.PI * 2;
    const lat = side * (lr.clear + WAIT_ROUND + 1.5) + Math.cos(turn) * r;
    const along = (down ? 1 : -1) * 7 + Math.sin(turn) * r;
    const x = st.x + ux * along - uz * lat;
    const z = st.z + uz * along + ux * lat;
    // (they are at that station now, as the network has it)
    g.node = best.node;
    g.path.length = 0;
    if (Math.hypot(x - g.x, z - g.z) < 1) return false;
    g.edge = null;
    g.toBus = false;
    g.wx0 = g.x;
    g.wz0 = g.z;
    g.wx1 = x;
    g.wz1 = z;
    g.wlen = Math.max(0.5, Math.hypot(x - g.x, z - g.z));
    g.s = 0;
    g.onFoot = g.kind !== SKI;
    g.state = GuestState.Walk;
    return true;
  }

  /**
   * A hungry guest has found `b` full. With a free table in reach they go on to it without a word;
   * with none it is a complaint.
   */
  private foundFull(g: Guest, b: Building, toNext: number, say = 0.3): boolean {
    const first = g.passedAt !== b.id;
    if (first) {
      g.passedAt = b.id;
      g.passedFull++;
    }
    if (toNext <= GO_ON_REACH) {
      if (first) this.wentOn.set(b.id, (this.wentOn.get(b.id) ?? 0) + 1);
      // (the third full terrace of a day is remembered, if they end it hungry)
      if (g.passedFull >= 3) g.turnedAway = true;
      return true;
    }
    g.turnedAway = true;
    if (first && this.rnd() < say) this.think(g, 'full', b.name);
    return false;
  }

  /**
   * The tables that will be taken at a place when someone setting out for it now gets there. From the door
   * they see for themselves; from further off they reckon with those walking there ahead of them, and with
   * the tables that come free in the time the walk takes.
   */
  private tablesTaken(a: { e: NetEdge; walk: number }): number {
    const b = a.e.hut!;
    const eating = this.eating.get(b.id) ?? 0;
    if (a.walk <= 20) return eating;
    return Math.max(0, eating * (1 - Math.min(1, a.walk / Math.max(240, a.e.time))) + (this.bound.get(b.id) ?? 0));
  }

  /** Whether someone of level `k` can ski on from a junction, and not only ride. */
  private skiOn(node: number, k: number): boolean {
    for (const e of this.net.nodes[node].out) if (e.kind === 'run' && !e.shut && !e.soft && e.cls <= k + 1) return true;
    return false;
  }

  /** What a meal at this place costs today. */
  mealPrice(b: Building): number {
    const t = BUILDING_TYPES[b.kind];
    return t.spend * [0.8, 1, 1.28][b.price] * (t.drink ? 1 : 1 + VIEW_MEAL * viewBonus(b.view)) * spendFactor(b);
  }

  private leaveTable(g: Guest): void {
    const b = g.hut;
    if (!b) return;
    this.eating.set(b.id, Math.max(0, (this.eating.get(b.id) ?? 1) - 1));
    const seats = this.seats.get(b.id);
    if (seats && seats[g.slot] === g) seats[g.slot] = null;
    if (g.staying) {
      g.staying = false;
      this.sitting.set(b.id, Math.max(0, (this.sitting.get(b.id) ?? 1) - 1));
    }
    g.hut = null;
  }

  /**
   * Would this guest, standing `walk` seconds from its door, go in at a thing to see or do? Once a
   * day at each; when it is its time of year, there is room, and the visit would be over before
   * dark; and then by who they are and what the sky is like. Each has a mind of their own about
   * each place, the same all day.
   */
  private goesIn(g: Guest, b: Building, walk: number, stay: number): boolean {
    const st = SIGHTS[b.kind];
    if (!st || g.bike || g.kind === XC || !b.open || g.been?.has(b.id) || !this.inSeason(b)) return false;
    if (st.after && g.kind === SKI && !g.goingHome) return false;
    if (this.clock.hour + (walk + stay) / SECONDS_PER_HOUR > 18.4) return false;
    if ((this.visiting.get(b.id) ?? 0) >= st.room || (this.visitedToday.get(b.id) ?? 0) >= BUILDING_TYPES[b.kind].places) return false;
    const v = Math.sin(g.id * 12.9898 + b.id * 78.233) * 43758.5453;
    // (someone who came up to look is keener than someone passing)
    return v - Math.floor(v) < sightFancy(this.resort, b, { foot: g.kind !== SKI, lodger: g.came === 'bed', skill: g.skill }, this.conditions) * (g.gazer ? 1.5 : 1);
  }

  /** In at a thing to see or do: counted at its till, and from now on they are there, on the map. */
  private goIn(g: Guest, e: NetEdge): void {
    const b = e.hut!;
    const st = SIGHTS[b.kind];
    const n = this.visiting.get(b.id) ?? 0;
    (g.been ??= new Set()).add(b.id);
    if (!st || !b.open || !this.inSeason(b) || n >= st.room) {
      // shut, or full, by the time they got to its door: on they go
      g.node = e.from;
      g.state = GuestState.Decide;
      return;
    }
    this.visiting.set(b.id, n + 1);
    this.visitedToday.set(b.id, (this.visitedToday.get(b.id) ?? 0) + 1);
    this.reached(g, { key: `see:${b.id}`, kind: 'fun', name: b.name, x: b.x, z: b.z });
    g.at = b;
    g.hut = null;
    g.edge = null;
    g.state = GuestState.Eat;
    g.timer = e.time * (0.75 + this.rnd() * 0.5);
    g.speed = 0;
    g.lean = 0;
    g.lastRun = -1;
    let spots = this.spots.get(b.id);
    if (!spots) this.spots.set(b.id, (spots = []));
    let slot = spots.indexOf(null);
    if (slot < 0) slot = spots.length;
    spots[slot] = g;
    g.slot = slot;
    this.placeAt(g, b);
    g.ry = NaN;
    if (this.onVisit) this.onVisit(g, b);
    g.sights++;
  }

  /** Where someone at a thing to see is just now: about the place, where they can be seen; or in the house, or on the ride, which is drawn with them on it. */
  private placeAt(g: Guest, b: Building): void {
    if (SIGHTS[b.kind]?.where !== 'about') {
      g.x = b.x;
      g.z = b.z;
      g.deck = NaN;
      g.pose = POSE.inside;
      return;
    }
    const p = People.SPOT;
    sightSpot(this.resort, b, g.slot, this.clock.time, p);
    g.x = p.x;
    g.z = p.z;
    g.deck = p.y;
    g.hx = p.hx;
    g.hz = p.hz;
    g.pose = POSE[p.pose];
  }

  /** The visit is over (`done`), or was cut short: out by the door again. */
  private comeOut(g: Guest, done = true): void {
    const b = g.at;
    if (!b) return;
    this.visiting.set(b.id, Math.max(0, (this.visiting.get(b.id) ?? 1) - 1));
    const spots = this.spots.get(b.id);
    if (spots && spots[g.slot] === g) spots[g.slot] = null;
    g.at = null;
    g.deck = NaN;
    g.ry = NaN;
    g.state = GuestState.Decide;
    g.pose = POSE.stand;
    const t = BUILDING_TYPES[b.kind];
    g.x = b.x + Math.sin(b.rot) * (t.radius + 3);
    g.z = b.z + Math.cos(b.rot) * (t.radius + 3);
    if (!done) return;
    // what it did for their day
    const c = this.conditions;
    if (b.kind === 'view') {
      const seen = viewBonus(b.view) * (0.3 + 0.7 * c.sunny) * (1 - c.murk);
      g.mood = Math.min(100, g.mood + 1.5 + 5 * seen);
      if (this.rnd() < 0.2 + 0.5 * seen) this.think(g, 'view', b.name);
      return;
    }
    if (b.kind === 'spa') g.cold = 0;
    g.mood = Math.min(100, g.mood + (b.kind === 'chapel' ? 2.5 : b.kind === 'spa' ? 7 : 4.5) - (b.price === 2 ? 1.5 : 0) + (b.price === 0 ? 0.5 : 0));
    if (b.price === 2 && this.rnd() < 0.25) this.think(g, 'pricey', b.name);
    else if (this.rnd() < 0.35) this.think(g, b.kind === 'kinder' ? 'kids' : 'fun', b.name);
  }

  /** A table where the sunset is watched: the resort's own, looking west over something worth seeing, by a lift that carries people down after dark. */
  private sunsetTable(b: Building): boolean {
    if (b.owner || BUILDING_TYPES[b.kind].drink || b.sunset < SUNSET_OPEN || b.view < 0.3) return false;
    const L = this.resort.lifts.find((l) => l.id === b.liftId);
    return !!L && !onSnow(L.type);
  }
  /** How likely a clear evening is to keep someone at such a table: 0 when the sky is not clear, the hour is wrong or the terrace is full of others doing the same. */
  private sunsetPull(g: Guest, b: Building, early: number): number {
    if (g.evening || g.staying || !this.sunsetTable(b)) return 0;
    const down = sunsetHour(this.clock.green);
    const hour = this.clock.hour;
    // (within an hour and a half of the sun going down; from three o'clock where it sets late)
    if (hour < Math.min(down - 1.5, 15.1) - early || hour > down) return 0;
    const clear = Math.max(0, (this.conditions.clear - 0.45) / 0.55);
    if (clear <= 0 || (this.sitting.get(b.id) ?? 0) >= seatsOf(b) * 0.7) return 0;
    return clear * b.sunset * (0.5 + 0.5 * viewBonus(b.view)) * [1.15, 1, 0.8][b.price];
  }
  /** Would someone passing stop at this table to see the sun go down? Each has a mind of their own about it, the same all evening. */
  private stopsForSunset(g: Guest, b: Building): boolean {
    if (g.forSunset || this.clock.hour > sunsetHour(this.clock.green) - 0.15) return false;
    const pull = this.sunsetPull(g, b, 0.1);
    if (pull <= 0) return false;
    const v = Math.sin(g.id * 7.7711 + b.id * 31.37) * 43758.5453;
    return v - Math.floor(v) < ((g.kind === SKI ? 0.25 : 0.4) + (g.came === 'bed' ? 0.3 : 0)) * pull;
  }
  /** Does someone getting up from this table sit on for the sunset instead? Whoever came for that does; of the last sitting of a clear day, some. */
  private staysOn(g: Guest, b: Building): boolean {
    const pull = this.sunsetPull(g, b, 0);
    if (pull <= 0) return false;
    if (g.forSunset) return true;
    return this.rnd() < ((g.kind === SKI ? 0.3 : 0.5) + (g.came === 'bed' ? 0.3 : 0)) * pull;
  }

  /** The sun is down: supper is paid, and it is time to ride down. */
  private supperOver(g: Guest): void {
    const b = g.hut;
    g.state = GuestState.Decide;
    g.pose = POSE.stand;
    g.goingHome = true;
    if (!b) {
      g.staying = false;
      return;
    }
    const fine = this.sunsetSky >= 0.45;
    if (this.onSupper) this.onSupper(g, b, fine);
    if (fine) {
      g.mood = Math.min(100, g.mood + 7);
      this.think(g, 'sunset', b.name);
    }
    this.leaveTable(g);
    const t = BUILDING_TYPES[b.kind];
    g.x = b.x + Math.sin(b.rot) * (t.radius + 3);
    g.z = b.z + Math.cos(b.rot) * (t.radius + 3);
  }

  /** Lunch is over. */
  private fed(g: Guest): void {
    const b = g.hut;
    if (b && !g.staying && this.staysOn(g, b)) {
      // lunch is paid, and they sit on where they are: supper comes when the sun is down
      g.budget -= this.onMeal ? this.onMeal(g, b) : this.mealPrice(b);
      g.hunger = 0;
      g.turnedAway = false;
      g.hungrySaid = false;
      g.cold = 0;
      g.staying = true;
      g.sights++;
      g.timer = 0;
      this.sitting.set(b.id, (this.sitting.get(b.id) ?? 0) + 1);
      return;
    }
    g.state = GuestState.Decide;
    g.pose = POSE.stand;
    if (!b) return;
    this.leaveTable(g);
    // back out through the door
    const t = BUILDING_TYPES[b.kind];
    g.x = b.x + Math.sin(b.rot) * (t.radius + 3);
    g.z = b.z + Math.cos(b.rot) * (t.radius + 3);
    const paid = this.onMeal ? this.onMeal(g, b) : this.mealPrice(b);
    g.budget -= paid;
    if (t.drink) {
      // a drink among people after skiing: the day ends well
      g.mood = Math.min(100, g.mood + 4.5 + this.conditions.sunny - (b.price === 2 ? 2 : 0) + (b.price === 0 ? 1 : 0));
      g.cold = Math.min(g.cold, 0.3);
      if (b.price === 2 && this.rnd() < 0.3) this.think(g, 'pricey', b.name);
      else if (this.rnd() < 0.3) this.think(g, 'apres', b.name);
      return;
    }
    g.hunger = 0;
    g.turnedAway = false;
    g.passedFull = 0;
    g.passedAt = -1;
    g.hungrySaid = false;
    g.cold = 0;
    // lunch looking out over the valley is remembered
    const seen = viewBonus(b.view) * (0.3 + 0.7 * this.conditions.sunny) * (1 - this.conditions.murk);
    // (a tray from a counter is a little less of a lunch; a drink at the umbrella bar a little more; under glass a cold day is forgotten)
    const extra = (b.service === 'self' ? -1 : 0) + (hasExtra(b, 'umbrella') ? 1.5 : 0) + (hasExtra(b, 'porch') ? 2.5 * Math.max(this.conditions.cold, this.conditions.murk) : 0);
    g.mood = Math.min(100, g.mood + { kiosk: 2.5, hut: 5, restaurant: 6 }[b.kind as 'kiosk' | 'hut' | 'restaurant'] + extra + this.conditions.sunny * 1.5 + seen * 2.5 - (b.price === 2 ? 2.5 : 0) + (b.price === 0 ? 1 : 0));
    if (b.price === 2 && this.rnd() < 0.4) this.think(g, 'pricey', b.name);
    else if (b.view >= VIEW_FINE && this.rnd() < 0.5 * seen) this.think(g, 'view', b.name);
    else if (this.rnd() < 0.3) this.think(g, 'meal', b.name);
    if (lookout(b)) g.sights++;
    // a good lunch stretches the afternoon a little
    g.leaveAt += 0.25 * SECONDS_PER_HOUR;
  }

  /** How much this guest would enjoy a stretch as it is today: its grade, and the state of the snow. */
  private liking(g: Guest, e: NetEdge): number {
    const k = g.skill;
    // chosen by the hardest pitch there is no way round, not by how the stretch starts
    let v = liking(k, e.ahead);
    if (v <= 0) return v;
    const run = e.run!;
    // chopped snow suits the strong and puts off the rest; untracked powder is what the best came for
    if (k <= 1) v *= 0.55 + 0.45 * run.surface;
    else if (k === 3) v *= 1 + (1 - run.surface) * 0.15;
    // a piste with the valley at one's feet is liked for it, on a day it can be seen
    v *= 1 + 0.22 * (run.scenery - 0.35) * (1 - 0.8 * this.conditions.murk);
    if (run.powder > 3) v *= k >= 2 ? 1 + Math.min(0.9, run.powder / 22) : run.powder > 10 ? 0.6 : 1.1;
    if (g.board) {
      // a board floats where skis sink, wants room for its turns, and is thrown about by bumps; a park is half of why they came
      if (run.powder > 3 && k >= 1) v *= 1 + Math.min(0.3, run.powder / 40);
      v *= 0.82 + 0.18 * run.surface;
      v *= 1 + Math.max(-0.1, Math.min(0.15, (run.width - 30) / 120));
      if (run.feature === 'park') v *= k >= 1 ? 1.45 : 1.1;
    }
    return v * (1 - 0.35 * run.slush) * (1 - 0.5 * e.thin) * (1 - 0.25 * this.conditions.murk);
  }

  /** Does a run that suits this guest, and that they have not been down today, start at this node or a few steps from it? */
  /** How tired someone is of a run: 0 not skied today .. 1 once they have been down it a time or two. */
  private wear(g: Guest, run: Run): number {
    return Math.min(1, (g.worn.get(run.id) ?? 0) / Math.max(300, run.length) / STALE_AFTER);
  }

  /** The freshest run of their kind that starts at a place or a few steps from it; 0.5 (neither new nor stale) where there is none. */
  private wearAbove(g: Guest, node: number): number {
    let best = 2;
    // (a run that is roped off, by the snow or by the owner, is no reason to ride up)
    for (const e of this.runsAbove(g.skill, node)) if (!e.shut && !e.soft) best = Math.min(best, this.wear(g, e.run!));
    return best > 1 ? 0.5 : best;
  }

  /** On a board: what the pushing costs on the run of theirs that has least of it, of those that start at a place (0 none .. 1.2). */
  private flatAbove(k: number, node: number): number {
    let best = Infinity;
    for (const e of this.runsAbove(k, node)) if (!e.shut && !e.soft) best = Math.min(best, Math.min(1.2, e.flat / BOARD_FLAT_M));
    return isFinite(best) ? best : 0;
  }

  /** per level of skier, per place: the runs of their kind that start there or within a short walk of there */
  private above: (NetEdge[] | undefined)[][] = [[], [], [], []];
  /**
   * The runs of a skier's kind that can be got onto from a place: at it, or by a walk of a couple of
   * minutes over any number of steps. (Two top stations that stand side by side lead to the same runs,
   * whichever of them the runs happen to be joined to.)
   */
  private runsAbove(k: number, node: number): NetEdge[] {
    let list = this.above[k][node];
    if (list) return list;
    list = [];
    const nodes = this.net.nodes;
    const seen = [node];
    const time = [0];
    for (let q = 0; q < seen.length; q++) {
      for (const e of nodes[seen[q]].out) {
        if (e.kind === 'run') {
          if (e.ahead <= k && e.ahead >= k - 1 && !list.includes(e)) list.push(e);
        } else if (e.kind === 'walk' && time[q] + e.time < 150 && !seen.includes(e.to)) {
          seen.push(e.to);
          time.push(time[q] + e.time);
        }
      }
    }
    return (this.above[k][node] = list);
  }

  /** Does a run the owner has shut start here, or a few steps from here? */
  /**
   * Would a ride up this lift lead to nothing, as things stand: at its top the best a skier of this
   * level could do is ride the same lift down again (every run they could take from there is roped
   * off or shut), or nothing at all?
   */
  private pointless(k: number, e: NetEdge): boolean {
    const via = this.aheadVia[k];
    if (!via || via.length !== this.net.nodes.length) return false;
    let node = e.to;
    for (let step = 0; step < 6; step++) {
      const v = via[node];
      if (!v) return true;
      if (v.kind === 'walk') {
        node = v.to;
        continue;
      }
      return v.kind === 'lift' && v.lift === e.lift;
    }
    return false;
  }

  private softAt(node: number): boolean {
    const nodes = this.net.nodes;
    for (const e of nodes[node].out) {
      if (e.kind === 'run' && e.soft) return true;
      if (e.kind === 'walk' && nodes[e.to].out.some((x) => x.kind === 'run' && x.soft)) return true;
    }
    return false;
  }

  private placeName(g: Guest): string {
    const n = this.net.nodes[g.node];
    if (n?.lift) return n.lift.name;
    const run = this.resort.runAt(g.x, g.z);
    return run ? run.name : 'the mountain';
  }

  private take(g: Guest, e: NetEdge): void {
    g.lastNode = g.node;
    g.lastWalk = e.kind === 'walk';
    if (e.kind === 'walk') g.afoot += e.length;
    g.node = e.to;
    if (e.kind === 'run' || e.kind === 'lift') g.rodeBus = false;
    if (e.kind === 'bus') {
      // on foot to the stop by the road, and there the wait
      const line = this.busLine;
      if (!line || !line.stops[e.s0] || !line.stops[e.s1]) {
        g.node = e.from;
        g.state = GuestState.Wait;
        g.timer = 20;
        return;
      }
      g.busFrom = e.s0;
      g.busTo = e.s1;
      g.bus = -1;
      g.toBus = true;
      g.edge = null;
      g.lastRun = -1;
      g.wx0 = g.x;
      g.wz0 = g.z;
      const a = this.rnd() * Math.PI * 2;
      const rr = 2 + this.rnd() * 5;
      g.wx1 = e.ax + Math.cos(a) * rr;
      g.wz1 = e.az + Math.sin(a) * rr;
      // (off the carriageway, on the side they came from)
      const off = Math.hypot(g.x - e.ax, g.z - e.az) || 1;
      g.wx1 += ((g.x - e.ax) / off) * 8;
      g.wz1 += ((g.z - e.az) / off) * 8;
      g.onFoot = true;
      g.wlen = Math.max(0.5, Math.hypot(g.wx1 - g.wx0, g.wz1 - g.wz0));
      g.s = 0;
      g.state = GuestState.Walk;
      return;
    }
    if (e.kind === 'run') {
      const run = e.run!;
      const fresh = g.lastRun !== run.id;
      g.lastRun = run.id;
      if (fresh) {
        this.runToday.set(run.id, (this.runToday.get(run.id) ?? 0) + 1);
        g.runs++;
        g.poled = 0;
        // (on the way home a run is the way home, not what they came up for: unless they rode up to ski it as the day's last)
        if (!g.goingHome || (g.legs.length && g.motive !== Motive.Home)) this.onto(g, run, !e.back && e.i0 > run.count * 0.15);
      }
      if (e.who === SKI && e.carry < 1) {
        // every descent chops the snow a little; narrow and steep runs go first. It is the metres skied
        // that wear a piste: someone who comes onto it half-way down wears half of it, and someone who
        // stops for lunch beside it and goes on has been down it once, not twice
        const share = Math.min(1, e.length / Math.max(1, run.length)) * (1 - e.carry);
        run.surface = Math.max(0, run.surface - (0.015 / Math.max(16, run.width)) * (1 + 0.3 * run.cls) * share);
        // and tracks out the fresh snow: by noon on a busy run it is gone
        run.powder *= 1 - (0.16 / Math.max(16, run.width)) * share;
      }
      g.edge = e;
      g.s = e.i0 * RUN_STEP;
      g.state = GuestState.Ski;
      // keep to where they already are across the new run
      const i = e.i0;
      const j = Math.min(run.count - 1, i + 1);
      let tx = run.line[j * 3] - run.line[i * 3];
      let tz = run.line[j * 3 + 2] - run.line[i * 3 + 2];
      const tl = Math.hypot(tx, tz) || 1;
      tx /= tl;
      tz /= tl;
      const room = Math.max(1, run.width / 2 - 2.5);
      const lat = Math.max(-room, Math.min(room, (g.x - run.line[i * 3]) * -tz + (g.z - run.line[i * 3 + 2]) * tx));
      g.lane = lat / room;
      if (fresh) g.phase = 0;
      // (measured at the first step on it, see `ski`)
      g.over = -1;
      // winter: by a hut's door, and where the run meets another, some pull up at the side: to wait for
      // the others, to look at the map, to decide. The keener the skier, the less often
      g.pause = false;
      const stop = e.who !== SKI || e.carry >= 0.5 ? 0 : (this.pauseNode[e.to] ?? 0);
      if (stop && g.lastStop !== e.to && e.length > 70) {
        const p = (stop === 2 ? 0.2 + (g.hunger > 0.6 ? 0.18 : 0) : 0.34) * [1.2, 1, 0.75, 0.5][g.skill];
        if (this.rnd() < p) {
          g.pause = true;
          g.pauseSide = lat >= 0 ? 1 : -1;
          if (stop === 2) {
            // on the hut's side of the piste
            const end = this.net.nodes[e.to];
            for (const o of end.out) {
              if (o.kind !== 'walk' || this.net.nodes[o.to].kind !== 'hut') continue;
              const q = Math.min(run.count - 1, e.i1);
              const p0 = Math.max(0, q - 1);
              const ux = run.line[q * 3] - run.line[p0 * 3];
              const uz = run.line[q * 3 + 2] - run.line[p0 * 3 + 2];
              g.pauseSide = (o.bx - run.line[q * 3]) * -uz + (o.bz - run.line[q * 3 + 2]) * ux >= 0 ? 1 : -1;
              break;
            }
          }
        }
      }
    } else if (e.kind === 'eat') {
      const b = e.hut!;
      const t = BUILDING_TYPES[b.kind];
      const n = this.eating.get(b.id) ?? 0;
      if (!b.open || n >= seatsOf(b)) {
        // the last table went while they were on their way: on to the next place if there is one in reach,
        // and otherwise lunch is put off and it is a grumble
        g.node = e.from;
        g.state = GuestState.Decide;
        this.lunchKnown = false;
        const next = b.open ? this.lunchRoom(g.kind)[g.skill][e.from] : Infinity;
        g.passedAt = -1;
        if (this.foundFull(g, b, next, 1)) g.mood -= 0.5;
        else {
          g.mood -= 2;
          g.hunger = Math.min(g.hunger, 0.49);
        }
        return;
      }
      this.eating.set(b.id, n + 1);
      this.reached(g, { key: `eat:${b.id}`, kind: 'eat', name: b.name, x: b.x, z: b.z });
      g.hut = b;
      g.edge = null;
      g.state = GuestState.Eat;
      // (from a counter with a tray lunch is over sooner, and the table is free again)
      g.timer = e.time * (0.8 + this.rnd() * 0.5) * (b.service === 'self' ? SELF_SERVICE.time : 1);
      g.speed = 0;
      g.lean = 0;
      // (lunch beside a piste is a stop on the way down it: the rest of it afterwards is the same descent)
      // a free place on the terrace; once the benches are full the rest eat indoors
      let seats = this.seats.get(b.id);
      if (!seats) this.seats.set(b.id, (seats = []));
      let seat = seats.indexOf(null);
      if (seat < 0) seat = seats.length;
      seats[seat] = g;
      g.slot = seat;
      const lay = terraceSeats(t.radius, hasExtra(b, 'terrace'));
      const fx = Math.sin(b.rot);
      const fz = Math.cos(b.rot);
      // in bad weather nobody sits outside
      const outdoors = seat < lay.cols * lay.rows && this.conditions.rain < 0.3 && this.conditions.cold < 0.7;
      if (outdoors) {
        // fill the benches from the middle outwards, front row first
        const row = Math.floor(seat / lay.cols);
        const k = seat % lay.cols;
        const col = Math.floor(lay.cols / 2) + (k % 2 ? (k + 1) / 2 : -k / 2);
        const out = lay.out(row);
        const across = lay.across(Math.max(0, Math.min(lay.cols - 1, col)));
        g.x = b.x + fx * out + fz * across;
        g.z = b.z + fz * out - fx * across;
        // the two rows at a table face each other
        const face = row % 2 === 0 ? 1 : -1;
        g.hx = fx * face;
        g.hz = fz * face;
        g.pose = POSE.sit;
      } else {
        g.x = b.x - fx * t.radius * 0.4;
        g.z = b.z - fz * t.radius * 0.4;
        g.pose = POSE.inside;
      }
    } else if (e.kind === 'see' && e.hut) {
      this.goIn(g, e);
    } else if (e.kind === 'see') {
      // about the square in front of the church, looking round
      const nd = this.net.nodes[e.from];
      const a = this.rnd() * Math.PI * 2;
      const rr = 5 + this.rnd() * 16;
      g.hut = null;
      g.edge = null;
      g.state = GuestState.Eat;
      g.timer = e.time * (0.6 + this.rnd() * 0.8);
      g.speed = 0;
      g.lean = 0;
      g.lastRun = -1;
      g.x = nd.x + Math.cos(a) * rr;
      g.z = nd.z + Math.sin(a) * rr;
      g.hx = -Math.cos(a);
      g.hz = -Math.sin(a);
      g.pose = POSE.stand;
      g.sawVillage = true;
      this.reached(g, { key: 'village', kind: 'village', name: 'the village on the mountain', x: nd.x, z: nd.z });
      g.mood = Math.min(100, g.mood + 5 + this.conditions.sunny * 2);
      this.sawToday++;
      g.sights++;
      if (g.kind !== SKI) this.sawOnFoot++;
      if (this.rnd() < 0.4) this.think(g, 'village', '');
    } else if (e.kind === 'lift') {
      const lr = this.lifts.get(e.lift!.id)!;
      const down = e.s1 < e.s0;
      // (where nothing is walked, someone on foot who rides down has seen what there was to see)
      if (down && g.kind === FEET && this.net.strollOnly) g.goingHome = true;
      const q = (down ? lr.qDown : lr.qUp)[e.s0];
      g.lift = lr;
      g.station = e.s0;
      g.dest = e.s1;
      g.down = down;
      g.slot = q.length;
      g.wait = 0;
      g.edge = null;
      g.lastRun = -1;
      q.push(g);
      g.state = GuestState.Queue;
    } else {
      // a way that leads by other places (to a terrace by way of the station it belongs to, to the
      // car park by way of a lift) is one walk: straight to where it ends, not from post to post
      const nodes = this.net.nodes;
      const isGate = (n: number) => nodes[n].kind === 'village' || nodes[n].kind === 'gate';
      const first = e;
      while (g.path.length && g.path[g.path.length - 1].kind === 'walk') e = g.path.pop()!;
      g.node = e.to;
      g.edge = null;
      g.wx0 = g.x;
      g.wz0 = g.z;
      g.wx1 = e.bx;
      g.wz1 = e.bz;
      g.onFoot = g.kind !== SKI || isGate(first.from) || isGate(e.to);
      const dest = this.net.nodes[e.to];
      if (dest.kind === 'station' && dest.lift) {
        // not through the station building: to the end of the queue they mean to join, or round the side
        const lr = this.lifts.get(dest.lift.id);
        const next = g.path[g.path.length - 1];
        if (lr) {
          const P = People.P;
          if (next && next.kind === 'lift' && next.lift === dest.lift) {
            const down = next.s1 < next.s0;
            this.slotPos(lr, next.s0, down, (down ? lr.qDown : lr.qUp)[next.s0].length + 2, P);
          } else {
            const st = dest.lift.stations[dest.station];
            const { ux, uz } = lr.axis(dest.station);
            const lat = lr.xSide[dest.station] * (lr.clear + 3);
            P.x = st.x - uz * lat;
            P.z = st.z + ux * lat;
          }
          g.wx1 = P.x;
          g.wz1 = P.z;
        }
      }
      if (e.to === this.net.village) {
        // home is somewhere among the houses
        const v = this.resort.world.village;
        const a = this.rnd() * Math.PI * 2;
        g.wx1 = v.x + Math.cos(a) * 22;
        g.wz1 = v.z + Math.sin(a) * 22;
      } else if (nodes[e.to].kind === 'gate') {
        // or between the cars
        const gi = this.net.gates.findIndex((x) => x.node === e.to);
        if (gi >= 0) {
          this.gateSpot(gi, People.P);
          g.wx1 = People.P.x;
          g.wz1 = People.P.z;
        }
      }
      g.wlen = Math.max(0.5, Math.hypot(g.wx1 - g.wx0, g.wz1 - g.wz0));
      g.s = 0;
      g.state = GuestState.Walk;
    }
  }

  // ---------------------------------------------------------------------------------------
  // moving

  private walk(g: Guest, h: number): void {
    const dx = g.wx1 - g.wx0;
    const dz = g.wz1 - g.wz0;
    let v: number;
    if (g.onFoot) {
      // (someone with a bike rides it, gently, wherever others walk)
      v = g.bike ? 3.4 : 1.7;
      g.pose = g.bike ? POSE.bike : POSE.walk;
    } else {
      // on skis off the piste: gliding if the ground helps, poling if it does not
      const w = this.resort.world;
      const drop = (w.heightAt(g.x, g.z) - w.heightAt(g.x + (dx / g.wlen) * 8, g.z + (dz / g.wlen) * 8)) / 8;
      v = drop > 0.05 ? Math.min(6, 2.4 + drop * 22) : Math.max(1, 2.4 + Math.min(0, drop) * 20);
      g.pose = drop > 0.05 ? POSE.ski : POSE.pole;
    }
    g.speed = v;
    g.s += v * h;
    const f = Math.min(1, g.s / g.wlen);
    // Across open ground people keep a little apart, each to a side of their own, and come together
    // where the way ends: a loose stream, not everyone treading the one line between two points.
    const ux = dx / g.wlen;
    const uz = dz / g.wlen;
    const side = (((g.id * 0.6180339887) % 1) * 2 - 1) * (g.onFoot ? Math.min(WALK_APART, g.wlen * 0.05) : Math.min(WALK_APART * 1.8, g.wlen * 0.08));
    let bow = Math.sin(Math.PI * f) * side;
    // downhill on skis nobody runs dead straight: easy turns, the wider the more it falls, none at either end
    const turns = !g.onFoot && g.wlen > 30;
    let swing = 0;
    let k = 0;
    let at = 0;
    let ease = 0;
    if (turns) {
      const w = this.resort.world;
      const falls = (w.heightAt(g.wx0, g.wz0) - w.heightAt(g.wx1, g.wz1)) / g.wlen;
      swing = Math.min(1, Math.max(0, falls - 0.02) / 0.08) * (1.1 + ((g.id * 0.5698402910) % 1));
      k = 6.283 / (24 + 14 * ((g.id * 0.7548776662) % 1));
      at = g.s * k + g.id;
      ease = Math.sin(Math.PI * f);
      bow += swing * ease * Math.sin(at);
    }
    g.x = g.wx0 + dx * f - uz * bow;
    g.z = g.wz0 + dz * f + ux * bow;
    // which way they face and how they lean is for the eye alone: on the step that is seen, and on the last of the way
    if (this.seen || f >= 1) {
      let turn = ((Math.PI * side) / g.wlen) * Math.cos(Math.PI * f);
      g.lean = 0;
      if (turns) {
        turn += swing * (ease * k * Math.cos(at) + (Math.PI / g.wlen) * Math.cos(Math.PI * f) * Math.sin(at));
        g.lean = -Math.cos(at) * 0.1 * swing * ease;
      }
      const hl = Math.hypot(1, turn);
      g.hx = (ux - uz * turn) / hl;
      g.hz = (uz + ux * turn) / hl;
    }
    if (f >= 1) {
      g.state = GuestState.Decide;
      g.speed = 0;
      if (g.toBus) {
        // at the stop: stand with the others until it comes
        g.toBus = false;
        const q = this.busQueue[g.busFrom];
        if (q && this.busLine) {
          q.push(g);
          g.state = GuestState.Bus;
          g.wait = 0;
          g.pose = POSE.stand;
        }
      }
    }
  }

  // ---------------------------------------------------------------------------------------
  // the ski bus

  /** The line changed, or is new: buses spread along it; anyone who was waiting or riding is set down where they were going. */
  private fitBuses(): void {
    const line = this.resort.busLine(this.ways);
    const sig = line ? `${line.buses}#${line.stops.map((s) => `${this.ways[s.way].id}:${Math.round(s.s)}`).join('|')}` : '';
    this.busLine = line;
    if (sig === this.busSig) {
      // the same line on a new network: those on their way keep their stop
      if (line) for (const g of this.guests) if ((g.toBus || g.state === GuestState.Bus) && line.stops[g.busTo]) g.node = this.net.gates[line.stops[g.busTo].way].node;
      return;
    }
    this.busSig = sig;
    for (const g of this.guests) {
      if (g.state !== GuestState.Bus && !g.toBus) continue;
      g.toBus = false;
      g.bus = -1;
      if (g.state === GuestState.Bus) {
        const nd = this.net.nodes[g.node] ?? this.net.nodes[this.net.village];
        g.x = nd.x;
        g.z = nd.z;
        g.ry = NaN;
        g.pose = POSE.stand;
        g.state = GuestState.Decide;
      }
    }
    this.buses = [];
    this.busQueue = line ? line.stops.map(() => []) : [];
    if (!line) return;
    const last = line.stops.length - 1;
    for (let j = 0; j < line.buses; j++) {
      // evenly round the loop: up the road, then back
      const f = (j / line.buses) * 2;
      const up = f < 1;
      const s = line.stops[0].s + (up ? f : 2 - f) * line.length;
      // the stop it last left
      let stop = up ? 0 : last;
      for (let q = 0; q <= last; q++) {
        if (up && line.stops[q].s <= s + 0.01) stop = q;
        if (!up && line.stops[last - q].s >= s - 0.01) stop = last - q;
      }
      this.buses.push({ s, dir: up ? 1 : -1, dwell: j === 0 ? TRANSPORT.bus.dwell : 0, stop, aboard: [] });
    }
  }

  /** The buses drive their line, set people down and take on those going their way. They stand through the night unless someone is still waiting. */
  private runBuses(h: number): void {
    const line = this.busLine!;
    const B = TRANSPORT.bus;
    const last = line.stops.length - 1;
    const hour = this.clock.hour;
    let wanted = this.evening || (hour >= 7.75 && hour < 18.25);
    if (!wanted) for (const q of this.busQueue) if (q.length) wanted = true;
    this.buses.forEach((b, j) => {
      if (b.dwell > 0) {
        this.boardBus(b, j);
        // (nowhere to go and nobody aboard: it stays where it is)
        if (!wanted && !b.aboard.length) return;
        b.dwell -= h;
        if (b.dwell > 0) return;
        b.dwell = 0;
        if (b.stop >= last) b.dir = -1;
        else if (b.stop <= 0) b.dir = 1;
      }
      b.s += b.dir * B.speed * h;
      const next = Math.max(0, Math.min(last, b.stop + b.dir));
      const at = line.stops[next].s;
      if ((b.dir > 0 && b.s < at) || (b.dir < 0 && b.s > at)) return;
      b.s = at;
      b.stop = next;
      // (a car park up a road of its own: the bus turns in, drives up and comes back)
      b.dwell = B.dwell + line.stops[next].more;
      if (next >= last) b.dir = -1;
      else if (next <= 0) b.dir = 1;
      for (let i = b.aboard.length - 1; i >= 0; i--) {
        const g = b.aboard[i];
        if (g.busTo !== next) continue;
        b.aboard.splice(i, 1);
        this.offBus(g, line.stops[next]);
      }
      this.boardBus(b, j);
    });
  }

  private boardBus(b: SkiBus, j: number): void {
    const q = this.busQueue[b.stop];
    if (!q || !q.length) return;
    for (let i = 0; i < q.length && b.aboard.length < TRANSPORT.bus.seats; i++) {
      const g = q[i];
      if (Math.sign(g.busTo - b.stop) !== b.dir) continue;
      q.splice(i--, 1);
      b.aboard.push(g);
      g.bus = j;
      g.pose = POSE.inside;
      this.busRides++;
      // a quarter of an hour at a bus stop in ski boots is remembered
      if (g.wait > 420) {
        this.busWaitedLong++;
        g.mood -= 3;
        if (this.rnd() < 0.5) this.think(g, 'buswait', '');
      }
    }
  }

  private offBus(g: Guest, stop: { x: number; z: number }): void {
    const a = this.rnd() * Math.PI * 2;
    const nd = this.net.nodes[g.node];
    // off on the side they are going to
    const off = nd ? Math.hypot(nd.x - stop.x, nd.z - stop.z) || 1 : 1;
    g.x = stop.x + (nd ? ((nd.x - stop.x) / off) * 8 : 0) + Math.cos(a) * 4;
    g.z = stop.z + (nd ? ((nd.z - stop.z) / off) * 8 : 0) + Math.sin(a) * 4;
    g.rx = g.x;
    g.rz = g.z;
    g.ry = NaN;
    g.bus = -1;
    g.rodeBus = true;
    g.pose = POSE.stand;
    g.speed = 0;
    g.state = GuestState.Decide;
  }

  /** Waiting at the stop (the bus takes them on when it comes); on the bus they are carried. */
  private onBus(g: Guest, h: number): void {
    if (g.bus >= 0) return;
    g.wait += h;
    g.speed = 0;
    // no bus any more, or none in twenty minutes: they give it up
    if (this.busLine && g.wait < 1200) return;
    const q = this.busQueue[g.busFrom];
    const i = q ? q.indexOf(g) : -1;
    if (i >= 0) q.splice(i, 1);
    g.node = this.nearestNode(g.x, g.z);
    g.mood -= 4;
    g.state = GuestState.Decide;
  }

  /** At the way in at the end of the day: the last steps to the car, and away. */
  private leave(g: Guest): void {
    const w = this.ways[g.gate];
    if (!g.atCar && w && Math.hypot(g.x - w.x, g.z - w.z) > 48) {
      g.atCar = true;
      this.gateSpot(g.gate, People.P);
      g.edge = null;
      g.wx0 = g.x;
      g.wz0 = g.z;
      g.wx1 = People.P.x;
      g.wz1 = People.P.z;
      g.onFoot = true;
      g.wlen = Math.max(0.5, Math.hypot(g.wx1 - g.wx0, g.wz1 - g.wz0));
      g.s = 0;
      g.state = GuestState.Walk;
      return;
    }
    this.depart(g);
  }

  /** Summer: along a path on foot, in file near its middle, either way on a trail; or on a bike, down a bike trail. */
  private hike(g: Guest, h: number): void {
    const e = g.edge!;
    const run = e.run!;
    const back = e.back;
    const riding = g.bike && e.who === 2;
    /** on cross-country skis, in the tracks */
    const striding = g.kind === XC && e.who === XC;
    const i0 = Math.max(0, Math.min(run.count - 2, Math.floor(g.s / RUN_STEP)));
    // how the path falls the way they are going
    const along = back ? -run.along[i0] : run.along[i0];
    let v: number;
    if (striding) {
      // a steady stride: quicker where the track falls, slow up a rise
      const target = trackSpeed(along, g.skill) * (1 - 0.15 * this.conditions.rain);
      g.speed = target > g.speed ? Math.min(target, g.speed + 0.8 * h) : Math.max(target, g.speed - 1.6 * h);
      v = g.speed;
      g.pose = POSE.stride;
    } else if (riding) {
      // a bike gathers speed down a pitch and loses it into a rise
      const target = bikeSpeed(along, g.skill, e.cls) * (1 - 0.25 * this.conditions.rain);
      g.speed = target > g.speed ? Math.min(target, g.speed + 2.4 * h) : Math.max(target, g.speed - 4 * h);
      v = g.speed;
      g.pose = POSE.bike;
    } else {
      v = (run.trail ? trailPace(along) : hikeSpeed(run.along[i0])) * (0.9 + 0.07 * g.skill);
      // (in ski boots, with the skis on the shoulder: slower, and nobody's idea of a day's skiing)
      if (g.kind === SKI) {
        v *= 0.8;
        g.mood -= h * CARRY_MOOD;
      }
      g.speed = v;
      g.pose = POSE.walk;
    }
    g.s += (back ? -v : v) * h;
    if (g.turnOn === e && Math.abs(g.s - e.i0 * RUN_STEP) >= g.turnAt) {
      // as far as they meant to go today: round, and back the way they came
      g.turnOn = null;
      const home = backAlong(this.net, e);
      if (home) {
        g.edge = home;
        g.node = home.to;
        g.lastNode = home.from;
        return;
      }
    }
    const i = Math.max(0, Math.min(run.count - 2, Math.floor(g.s / RUN_STEP)));
    const meadow = !run.trail && !riding && !striding;
    const room = Math.min(meadow ? MEADOW_APART : 4, Math.max(0.6, run.width / 2 - 2.5));
    // (down a meadow each takes a line of their own, wherever they came onto it)
    if (meadow) {
      const go = (((g.id * 0.6180339887) % 1) * 2 - 1) - g.lane;
      g.lane += Math.sign(go) * Math.min(Math.abs(go), (h * v * 0.3) / room);
    }
    const lane = Math.max(-1, Math.min(1, g.lane));
    // on foot: each keeps a line of their own, and on a narrow path those coming the other way pass on the other side;
    // on a bike: one line down the trail, swinging through its turns
    // (the line worn into the ground is the one they ride: down a piste it swings from side to side, on a path shared with walkers it is narrow)
    const worn = !riding ? 0 : !run.trail ? bikeLineOffset(g.s, run.width) : run.summerUse === 'both' ? sharedLineOffset(g.s) : 0;
    // (on a cross-country track: in the pair of tracks on their own side)
    const lat = striding ? (back ? -1.15 : 1.15) : riding ? worn + lane * 0.4 : lane * room + Math.sin(g.s / 23 + g.id) * (run.trail ? 0.35 : 1.4) + (run.trail ? (back ? -0.7 : 0.7) : 0);
    g.lean = !riding ? 0 : (!run.trail ? -Math.cos(g.s / 21) * 0.3 : Math.sin(g.s / 9 + g.id) * 0.1) * Math.min(1, v / 6);
    const f = g.s / RUN_STEP - i;
    const a = i * 3;
    let tx = run.line[a + 3] - run.line[a];
    let tz = run.line[a + 5] - run.line[a + 2];
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl;
    tz /= tl;
    g.x = run.line[a] + (run.line[a + 3] - run.line[a]) * f - tz * lat;
    g.z = run.line[a + 2] + (run.line[a + 5] - run.line[a + 2]) * f + tx * lat;
    g.hx = back ? -tx : tx;
    g.hz = back ? -tz : tz;
    // where people walk shows on the traffic map as it does in winter
    const n = this.trafficN;
    const ci = Math.floor((g.x + this.half) / TRAFFIC_CELL);
    const cj = Math.floor((g.z + this.half) / TRAFFIC_CELL);
    if (ci >= 0 && cj >= 0 && ci < n && cj < n) {
      const t = (this.traffic[cj * n + ci] += h * 0.25);
      if (t > this.trafficPeak) this.trafficPeak = t;
    }
    if (back ? g.s <= e.i1 * RUN_STEP : g.s >= e.i1 * RUN_STEP) {
      const k = g.skill;
      const c = this.conditions;
      if (striding) {
        if (e.cls > k) {
          g.mood -= 2 + 2 * Math.min(2, e.length / 800);
          if (this.rnd() < 0.4) this.think(g, 'climb', run.name);
        } else {
          // a track of their own, in the sun
          g.mood += (e.length / 100) * 0.2 * (g.seen.has(run.id) ? 0.6 : 1) * (0.6 + 0.6 * c.sunny) * (1 - 0.5 * c.rain);
          if (e.length > 400 && this.rnd() < 0.15) this.think(g, 'track', run.name);
        }
      } else if (riding) {
        if (e.cls > k) {
          g.mood -= 3 + 2 * Math.min(2, e.length / 500);
          if (this.rnd() < 0.5) this.think(g, 'hard', run.name);
        } else {
          // a trail of their own level, ridden clean
          g.mood += fit(k, e.cls) * (e.length / 100) * 0.3 * (g.seen.has(run.id) ? 0.7 : 1) * (1 - 0.5 * c.rain);
          if (e.length > 300 && this.rnd() < 0.2) this.think(g, 'ride', run.name);
        }
      } else if (g.kind === SKI) {
        // someone who came to ski: said once
        if (!g.carriedSaid && e.length > 120 && this.rnd() < 0.6) {
          g.carriedSaid = true;
          this.think(g, 'carry', run.name);
        }
      } else if (e.cls > k + 1) {
        g.mood -= 4 + 3 * Math.min(2, e.length / 500);
        if (this.rnd() < 0.5) this.think(g, 'hard', run.name);
      } else {
        // a first walk down a path in the sun is what they came for
        g.mood += (e.length / 100) * 0.24 * (g.seen.has(run.id) ? 0.4 : 1) * (0.55 + 0.65 * c.sunny);
        if (e.length > 300 && this.rnd() < 0.2) this.think(g, c.sunny > 0.5 && this.rnd() < 0.5 ? 'view' : 'walk', run.name);
      }
      g.seen.add(run.id);
      if (g.kind === FEET) {
        const it = stretchOf(e);
        if (g.trod.has(it)) g.again++;
        else g.trod.add(it);
      }
      if (!riding && !striding && g.kind !== SKI && e.vista > 0 && !g.looked.has(e.to)) {
        // where the trail comes out at a view: the first time there, they stand a while and look
        g.looked.add(e.to);
        this.lookedToday++;
        this.reached(g, { key: `view:${run.id}:${e.back ? 0 : 1}`, kind: 'view', name: `the view at the end of ${run.name}`, x: this.net.nodes[e.to].x, z: this.net.nodes[e.to].z });
        g.mood = Math.max(0, Math.min(100, g.mood + (2 + 5 * e.vista) * (0.35 + 0.65 * c.sunny) * (1 - 0.7 * c.murk)));
        if (this.rnd() < 0.5) this.think(g, 'view', run.name);
        g.state = GuestState.Wait;
        g.timer = 25 + this.rnd() * 60;
        g.pose = POSE.stand;
        g.speed = 0;
        return;
      }
      g.mood = Math.max(0, Math.min(100, g.mood));
      g.state = GuestState.Decide;
      this.choose(g);
    }
  }

  /**
   * A skier's heading, along the run and swung by the turn, and their lean: `o` is how far they
   * had come over from the line of the run before (1: all the way), over `reach` metres.
   */
  private face(g: Guest, tx: number, tz: number, swing: number, turn: number, carve: number, o: number, reach: number): void {
    const edge = Math.cos(g.phase);
    const across = ((edge * swing * 6.283) / turn) * 1;
    const hl = Math.hypot(1, across);
    g.hx = (tx - tz * across) / hl;
    g.hz = (tz + tx * across) / hl;
    if (o < 1) {
      const turning = (6 * o * (1 - o)) / reach;
      const vx = g.hx - g.offX * turning;
      const vz = g.hz - g.offZ * turning;
      const vl = Math.hypot(vx, vz) || 1;
      g.hx = vx / vl;
      g.hz = vz / vl;
    }
    g.lean = -edge * 0.4 * carve;
  }

  private ski(g: Guest, h: number): void {
    if (g.edge!.who !== SKI || g.edge!.carry >= 1) {
      this.hike(g, h);
      return;
    }
    const e = g.edge!;
    const run = e.run!;
    const k = g.skill;
    const i = Math.min(run.count - 2, Math.floor(g.s / RUN_STEP));
    const along = run.along[i];
    // bare ground that is not roped off (a short stretch, or a run the owner keeps open): skis off, and down it on foot until the snow begins again
    const afoot = (e.carry > 0 && run.bare?.[i] === 2) || run.bare?.[i] === 4;
    // (a board stops gliding sooner than skis do, and there are no poles to push with)
    const gliding = along >= (g.board ? BOARD_GLIDE : 0.035);
    let target = afoot ? hikeSpeed(along) * (0.9 + 0.07 * k) * 0.8 : g.board && !gliding ? Math.min(skiSpeed(along, k, e.cls), 2.5) * 0.62 : skiSpeed(along, k, e.cls);
    if (afoot) {
      g.speed = Math.min(g.speed, target);
      g.mood -= h * CARRY_MOOD;
      if (!g.carriedSaid) {
        g.carriedSaid = true;
        this.think(g, 'carry', run.name);
      }
    }
    // pulling up: over the last stretch before a place they mean to stop at, they slow and drift to the side of the piste
    const left = e.i1 * RUN_STEP - g.s;
    const easing = g.pause && left < 60 ? 1 - Math.max(0, left) / 60 : 0;
    if (easing > 0) {
      target = Math.max(2.2, target * (1 - 0.75 * easing));
      g.lane = Math.max(-1, Math.min(1, g.lane + g.pauseSide * h * 0.3));
    } else {
      // a run is skied over its whole width: everyone bears over to a part of it of their own, on each run
      // another, and comes in again towards the end of it, where the lift or the next run is
      const own = (((g.id * 0.6180339887 + run.id * 0.3779645) % 1) * 2 - 1) * 0.8 * Math.min(1, Math.max(0, (run.count - 1) * RUN_STEP - g.s) / 140);
      const go = own - g.lane;
      g.lane += Math.sign(go) * Math.min(Math.abs(go), h * (Math.abs(g.lane) > 0.72 ? 0.05 : 0.004 * g.speed));
    }
    // gravity brings the speed up; a skier checks it with turns; on the flat it bleeds away
    if (target > g.speed) g.speed = Math.min(target, g.speed + (gliding ? 1.1 + along * 8 : 0.9) * h);
    else g.speed = Math.max(target, g.speed - (gliding ? 3 : Math.max(0.12, 9.8 * (0.045 - along))) * h);
    const poling = !afoot && !gliding && g.speed < target + 0.4;
    if (poling) g.poled += g.board ? h * 1.5 : h;
    g.pose = afoot ? POSE.walk : poling ? POSE.pole : POSE.ski;
    g.s += g.speed * h;
    // turns: wide and round on a pitch, none when there is no speed to turn with
    const carve = Math.min(1, Math.max(0, (g.speed - 3) / 4)) * Math.min(1, Math.max(0, (along - 0.03) / 0.09));
    // (some like short turns and some long ones)
    const turn = (22 + k * 9 + g.speed * 1.6) * (0.84 + 0.36 * ((g.id * 0.7548776662) % 1));
    g.phase += ((g.speed * h) / turn) * 6.283;
    const room = Math.max(1, run.width / 2 - 2.5);
    const swing = Math.min(room * 0.6, 3.2 + k * 1.3 + (e.cls > k ? 2 : 0)) * carve;
    const keep = Math.max(-1, Math.min(1, g.lane)) * (room - swing);
    const lat = keep + Math.sin(g.phase) * swing;
    const f = g.s / RUN_STEP - i;
    const a = i * 3;
    const px = run.line[a] + (run.line[a + 3] - run.line[a]) * f;
    const pz = run.line[a + 2] + (run.line[a + 5] - run.line[a + 2]) * f;
    // the way the run goes here, taken over some fifty metres: at a sharp bend whoever skis at the edge
    // comes round in an arc, and is not swept across at the corner
    const near = Math.max(0, i - 4) * 3;
    const last = i + 4 > run.count - 2;
    const far = Math.min(run.count - 2, i + 4) * 3;
    let tx = run.line[far] + (run.line[far + 3] - run.line[far]) * (last ? 1 : f) - run.line[near] - (run.line[near + 3] - run.line[near]) * (i < 4 ? 0 : f);
    let tz = run.line[far + 2] + (run.line[far + 5] - run.line[far + 2]) * (last ? 1 : f) - run.line[near + 2] - (run.line[near + 5] - run.line[near + 2]) * (i < 4 ? 0 : f);
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl;
    tz /= tl;
    const wasX = g.x;
    const wasZ = g.z;
    g.x = px - tz * lat;
    g.z = pz + tx * lat;
    if (g.over < 0) {
      // from where they come: one run does not lie on the line of the next, and nobody jumps across
      g.offX = wasX - g.x;
      g.offZ = wasZ - g.z;
      g.over = Math.hypot(g.offX, g.offZ) < 0.3 + g.speed * h ? 1 : 0;
    }
    const o = g.over;
    let reach = 0;
    if (o < 1) {
      const still = 1 - o * o * (3 - 2 * o);
      g.x += g.offX * still;
      g.z += g.offZ * still;
      reach = Math.max(24, Math.hypot(g.offX, g.offZ) * 3.5);
      g.over = Math.min(1, o + (g.speed * h) / reach);
    }
    // which way they face and how far they lean is for the eye alone: on the step that is seen (and, below, on the last one skied)
    const seen = this.seen;
    if (seen) this.face(g, tx, tz, swing, turn, carve, o, reach);

    // tracks in the snow
    const n = this.trafficN;
    const ci = Math.floor((g.x + this.half) / TRAFFIC_CELL);
    const cj = Math.floor((g.z + this.half) / TRAFFIC_CELL);
    if (ci >= 0 && cj >= 0 && ci < n && cj < n) {
      const v = (this.traffic[cj * n + ci] += h);
      if (v > this.trafficPeak) this.trafficPeak = v;
    }

    // now and then someone is hurt (about two in a thousand visitors a day): more often out of their depth, on a worn surface, and at speed
    if (g.speed > 3 && this.rnd() < h * 3e-6 * this.accidents * (e.cls > k ? 5 : 1) * (2.5 - 1.5 * run.surface) * (g.speed > 14 ? 1.5 : 1) * (run.feature === 'park' ? PARK_FALLS : 1) * (e.thin >= 1 ? THIN_FALLS : 1)) {
      if (!seen) this.face(g, tx, tz, swing, turn, carve, o, reach);
      this.hurt(g, run);
      return;
    }
    // out of their depth, people fall
    if (e.cls > k && g.speed > 3 && this.rnd() < h * 0.003) {
      if (!seen) this.face(g, tx, tz, swing, turn, carve, o, reach);
      g.state = GuestState.Down;
      g.pose = POSE.down;
      g.timer = 5 + this.rnd() * 6;
      g.speed = 0;
      g.mood -= 3;
      if (this.rnd() < 0.5) this.think(g, 'fall', run.name);
      return;
    }

    if (g.s >= e.i1 * RUN_STEP) {
      if (!seen) this.face(g, tx, tz, swing, turn, carve, o, reach);
      this.finished(g, e, run);
      if (g.pause) {
        // stopped at the side: a look round, and then the choice of where to go from here
        g.pause = false;
        g.lastStop = e.to;
        this.pausedToday++;
        g.state = GuestState.Wait;
        g.timer = 3 + this.rnd() * 9 + (this.pauseNode[e.to] === 2 ? 3 : 0);
        g.pose = POSE.stand;
        g.speed = 0;
        g.lean = 0;
        return;
      }
      g.state = GuestState.Decide;
      // those who do not mean to stop decide in the same breath, and ski on through the junction
      this.choose(g);
    }
  }

  /** The end of a stretch: how was it? */
  private finished(g: Guest, e: NetEdge, run: Run): void {
    const k = g.skill;
    const f = fit(k, e.cls);
    const again = g.seen.has(run.id);
    if (e.cls > k) {
      g.mood -= (5 + 4 * Math.min(2, e.length / 500)) * (g.lesson ? 0.5 : 1);
      if (this.rnd() < 0.6) this.think(g, 'hard', run.name);
    } else {
      // the first time down a run is the best (and what was walked of it was no run at all)
      g.mood += f * (e.length / 100) * 0.3 * (again ? 0.5 : 1) * (1 - e.carry);
      // what is laid out on it: a park to lap, a clock to race, arches and animals for the little ones
      const share = Math.min(1, e.length / Math.max(1, run.length));
      if (run.feature === 'park' && k >= 1) {
        g.mood += (g.board ? 2.4 : 1.6) * share;
        if (this.rnd() < 0.12 * share) this.think(g, 'park', run.name);
      } else if (run.feature === 'kids' && k === 0) {
        g.mood += 2 * share;
        if (this.rnd() < 0.15 * share) this.think(g, 'kids', run.name);
      } else if (run.feature === 'race' && k >= 2 && share > 0.6 && this.rnd() < TIMED_SHARE) {
        g.mood += 1.2;
        this.onTimed?.(g, run);
        if (this.rnd() < 0.3) this.think(g, 'timed', run.name);
      }
      if (f >= 1 && e.length > 300 && this.rnd() < 0.25) this.think(g, 'great', run.name);
      else if (f < 0.5 && e.length > 300 && this.rnd() < 0.2) this.think(g, 'easy', run.name);
    }
    g.seen.add(run.id);
    g.worn.set(run.id, (g.worn.get(run.id) ?? 0) + e.length);
    if (g.poled > 45) {
      g.mood -= Math.min(8, (g.poled - 45) / 10);
      if (this.rnd() < 0.5) this.think(g, g.board ? 'skate' : 'flat', run.name);
    }
    g.poled = 0;
    const dens = (this.runNow.get(run.id) ?? 0) / Math.max(1, run.length * run.width);
    if (dens > 0.006) {
      g.mood -= 1.5;
      if (this.rnd() < 0.2) this.think(g, 'crowd', run.name);
    }
    // the snow underfoot
    const long = Math.min(1.5, e.length / 600);
    const c = this.conditions;
    // skiing warms people up, the more so in the sun
    g.cold = Math.max(0, g.cold - (e.time / 1500) * (1 + c.sunny) * (1 - 0.55 * c.cold));
    if (c.sunny > 0.6 && e.cls <= k && this.rnd() < 0.006 + 0.1 * run.scenery * run.scenery) {
      g.mood += 1.5;
      this.think(g, 'view', run.name);
    }
    if (c.murk > 0.5 && this.rnd() < 0.05) {
      g.mood -= 1;
      this.think(g, 'murk', run.name);
    }
    if (e.cls <= k) {
      const s = run.surface;
      if (k <= 1 && s < 0.45) {
        g.mood -= (0.45 - s) * 7 * long;
        if (this.rnd() < 0.25) this.think(g, 'rough', run.name);
      } else if (k <= 2 && s > 0.85 && this.rnd() < 0.08) {
        g.mood += 1;
        this.think(g, 'smooth', run.name);
      } else if (k === 3 && s < 0.4 && this.rnd() < 0.1) {
        g.mood += 1;
        this.think(g, 'bumps', run.name);
      }
      if (run.powder > 3) {
        if (k >= 2) {
          g.mood += Math.min(5, run.powder / 5) * long;
          if (this.rnd() < 0.3) this.think(g, 'powder', run.name);
        } else if (run.powder > 10) {
          g.mood -= 2 * long;
          if (this.rnd() < 0.2) this.think(g, 'deep', run.name);
        } else g.mood += 0.8 * long;
      }
    }
    if (run.slush > 0.3) {
      g.mood -= run.slush * 2 * long;
      if (this.rnd() < 0.12) this.think(g, 'slush', run.name);
    }
    if (e.thin > 0.3) {
      g.mood -= e.thin * 3 * long;
      if (this.rnd() < 0.15) this.think(g, 'thin', run.name);
    }
    g.mood = Math.max(0, Math.min(100, g.mood));
  }
}
