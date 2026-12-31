import { ROAD_HALF, roadwayOf } from '../gen/roadway';
import { World } from '../gen/terrain';
import { gradingPitch, resample, splineThrough } from '../gen/route';
import { ADDONS, AddonId, LIFT_TYPES, LiftPace, LiftType, LiftTypeId, PACES, liftCapacity, liftNoun, ropeSpeed, windLimitOf, onSnow } from './liftTypes';
import { SEASON_DAYS, WindField } from './wind';
import { Avalanches, BLAST_REACH, BLAST_SHOTS } from './avalanche';
import { SnowField } from './snow';
import { DrivePlan, DriveGround, driveCharge, driveFromLine, driveWords, planDrive } from './drive';
import { SceneryField, VIEW_FINE, viewWord } from './scenery';
import { BRIDGE_DROP, BRIDGE_REACH, BridgeSpan, CoasterTrack, FERRATA_MIN_RISE, ZipLine, bridgeAt, bridgeSpan, coasterTrack, ferrataRoute, zipAt, zipLine } from './rides';
import { BASE_NEAR, BOOST_CAP, DEPOT_REACH, DEPOT_SUPPLY, DORM_WING_BEDS, EXTRAS, ExtraId, GARAGE_PLACES, PORCH_SEATS, RUN_FEATURES, RunFeatureId, SELF_SERVICE, SOLAR_COST, STAFF_HOUSE, Service, TERRACE_SEATS, UMBRELLA_SPEND } from './extras';

/**
 * The resort: everything the player builds on the generated mountain. Runs and lifts are
 * data laid over the terrain; the ground itself only changes through explicit landscaping,
 * and every change to it is recorded so it can be shown, costed and undone.
 */

export type Difficulty = 'green' | 'blue' | 'red' | 'black';
export const DIFFICULTIES: Difficulty[] = ['green', 'blue', 'red', 'black'];
/**
 * Hardest sustained stretch (rise over run) that still counts as green, blue, red. Blue and
 * red are the limits of the piste standard used in the Alps (DIN 32912, ÖNORM S 4611): 25%
 * and 40%, along the run and across it, short sections excepted. Green is the gentler half
 * of blue, as in France.
 */
export const GRADE_LIMITS = [0.15, 0.25, 0.4];
/** Share of what a lift cost that counts against rebuilding it as another kind on the same line. */
export const UPGRADE_CREDIT = 0.4;
/** Baseline over which the ground's slope is measured, metres. */
export const SLOPE_BASE = 40;
/** Spacing of the samples along a run's centre line, metres. */
export const RUN_STEP = 6;
export const RUN_WIDTH_MIN = 16;
export const RUN_WIDTH_MAX = 90;
/** What moving a cubic metre of earth costs. */
export const EARTH_COST = 2.5;

export { gradingPitch };

export function gradeClass(grade: number): number {
  return grade < GRADE_LIMITS[0] ? 0 : grade < GRADE_LIMITS[1] ? 1 : grade < GRADE_LIMITS[2] ? 2 : 3;
}

/**
 * How a mountain's ground divides by pitch as it lies, in per cent of the playable square: green,
 * blue, red, black (up to 70 %) and too steep for a run. The pitch is taken over 48 m, as a run of
 * some width meets it.
 */
export function groundByGrade(world: World): [number, number, number, number, number] {
  const n = world.grid;
  const h = world.heights;
  const bins = [0, 0, 0, 0, 0];
  let all = 0;
  for (let j = 3; j < n - 3; j += 2) {
    for (let i = 3; i < n - 3; i += 2) {
      const k = j * n + i;
      const s = Math.hypot(h[k + 3] - h[k - 3], h[k + 3 * n] - h[k - 3 * n]) / (6 * world.cell);
      bins[s < GRADE_LIMITS[0] ? 0 : s < GRADE_LIMITS[1] ? 1 : s < GRADE_LIMITS[2] ? 2 : s < 0.7 ? 3 : 4]++;
      all++;
    }
  }
  const pc = (b: number) => Math.round((100 * b) / all);
  return [pc(bins[0]), pc(bins[1]), pc(bins[2]), pc(bins[3]), pc(bins[4])];
}

/** A block of grid cells, inclusive. */
export interface Rect {
  i0: number;
  j0: number;
  i1: number;
  j1: number;
}

export interface RunPlan {
  /** x,z control points from top to bottom, as placed */
  points: number[];
  width: number;
  /** a summer trail, not a piste: graded as a path is */
  trail?: boolean;
  /** a trail laid as a cross-country track: tracks are set in the snow on it for cross-country skiers while enough lies there; a path like any other the rest of the year */
  track?: boolean;
  /** x,y,z along the centre line every RUN_STEP metres, on the ground as it is */
  line: Float32Array;
  count: number;
  /**
   * per sample: how hard the stretch is, rise over run. The greater of its pitch down the
   * run and its tilt across it, which is how pistes are graded.
   */
  steep: Float32Array;
  /** per sample: gradient along the direction of travel, positive downhill */
  along: Float32Array;
  /** per sample: tilt across the run, rise over run */
  side: Float32Array;
  /** per sample: slope of the ground itself, down its own fall line */
  fall: Float32Array;
  length: number;
  drop: number;
  avgGrade: number;
  /** the pitch held for 85 m on end, or the mean over any 150 m if greater: short steps do not count */
  maxGrade: number;
  cls: number;
  difficulty: Difficulty;
  /** metres that are nearly flat, run uphill, or tilt sideways */
  flatLength: number;
  uphillLength: number;
  tiltLength: number;
  /** forest that has to be felled, square metres */
  forestArea: number;
  cost: number;
  /** reasons it cannot be built */
  issues: string[];
  /** things the player should know */
  notes: string[];
}

/** The stretches of a list of flags that are set, as first and last index of each. */
function spans(flags: Uint8Array): number[] {
  const out: number[] = [];
  for (let i = 0; i < flags.length; i++) {
    if (!flags[i]) continue;
    let j = i;
    while (j + 1 < flags.length && flags[j + 1]) j++;
    out.push(i, j);
    i = j;
  }
  return out;
}

/** What a run or a trail is in summer: a footpath, a bike trail, both, or rested (grazed, and nobody is sent down it). */
export type SummerUse = 'walk' | 'bike' | 'both' | 'rest';
/**
 * Who decides from day to day what a run is. `auto`, "By the snow": skied while enough of it has
 * the snow for it, a path once it is clear. `ski`: the owner keeps it a ski run whatever lies on
 * it (thin cover is skied, bare ground walked). `path`: the owner keeps it a path whatever lies
 * on it (under snow it is a prepared track for walkers, at a snowcat's cost).
 */
export type RunRule = 'auto' | 'ski' | 'path';
export const RUN_RULE_LABEL: Record<RunRule, string> = { auto: 'By the snow', ski: 'Ski run', path: 'Path' };
/**
 * What a run is today: skied; walked and ridden as a path; a cross-country track, set in the snow
 * that lies on a trail laid for it; or neither (patchy snow, a rested meadow, a trail under the snow).
 */
export type RunUse = 'ski' | 'path' | 'none' | 'track';
/**
 * "By the snow": a piste becomes a ski run on the morning the whole of it has the snow for it
 * (`SNOW_MIN`, from edge to edge and from top to bottom: nobody is to ski on grass), and stays one
 * until less than the second share of its length has. In between, what has lost its snow is roped off.
 */
export const SKI_FROM = 1;
export const SKI_UNTIL = 0.25;
/**
 * On a run the snow decides for, the owner may let a short stretch without snow be walked across
 * with the skis carried instead of having it roped off: the lengths on offer, m (0, as a game
 * begins: nothing bare is walked). With stretches walked, a run still needs the second figure's
 * share of its length under snow to open.
 */
export const WALK_ACROSS = [0, 40, 80];
export const SKI_FROM_WALKED = 0.85;
/** How much snow has to lie on all of a run before the snow opens it, cm: the least that can be skied, or more for an owner who wants no thin cover. */
export const OPEN_AT = [8, 15, 25];
/** The cannons stop once this much lies where they stand, natural and made together, cm; 0: they lay their full base whatever lies. */
export const GUNS_TO = [0, 30, 50];
/** When a snow depot spreads its heap: after so many freezing mornings at the heap from the end of summer on; 0: on the first morning of winter; -1: only by hand. */
export const DEPOT_AT = [1, 2, 3, 0, -1];
/** The owner's standing rules for what opens and shuts by itself. */
export interface Rules {
  /** the longest bare stretch that is walked across on a run the snow decides for, m (0: none) */
  walkAcross: number;
  /** centimetres on all of a run before it opens as a ski run by the snow */
  openAt: number;
  /** the depth at which the cannons stop, cm (0: the full base) */
  gunsTo: number;
  /** the evenings on which the floodlights go on: all of them, or only at weekends and in holiday weeks */
  lightDays: 'all' | 'busy';
  /** a hut or bar nobody can get to today: stands shut and unpaid ('reached'), or is staffed all the same ('always') */
  houses: 'reached' | 'always';
  /** a chairlift or gondola on a day when nothing is skied: its queue sets its pace ('queue': a third of its chairs while it is quiet, more as people wait), or it runs at the pace set on its card ('set') */
  quiet: 'queue' | 'set';
  /** when a snow depot spreads its heap: one of `DEPOT_AT` */
  depot: number;
}
export const RULES_USUAL: Rules = { walkAcross: 0, openAt: 8, gunsTo: 0, lightDays: 'all', houses: 'reached', quiet: 'queue', depot: 2 };
/** Every switch as it stood when the plan was kept: runs and trails (id, rule, shut, cannons running, lights on), lifts (id, mode, busy days only), the resort's own houses (id, open). */
export interface Plan {
  name: string;
  runs: [number, RunRule, number, number, number][];
  lifts: [number, LiftMode, number][];
  houses: [number, number][];
}
export const PLANS_MOST = 8;
/** A path is walked while snow lies on less than this share of it; this many centimetres count as lying. */
export const PATH_CLEAR = 0.3;
export const PATH_SNOW = 3;
/** On a run the owner keeps open for skiing, a stretch with less than this is bare ground: walked, with the skis on the shoulder, cm. */
export const BARE_CM = 2;
/** A path kept open under the snow: a track rolled for walkers each night, EUR a metre a day. */
export const WINTER_PATH_PER_M = 0.15;
/** Why nothing can be planned on land the council keeps closed. */
const closedWords = (name: string): string => `${name} is closed to building: the council has to open it first`;
export const SUMMER_USE_LABEL: Record<SummerUse, string> = { walk: 'Footpath', bike: 'Bike trail', both: 'Walkers and bikes', rest: 'Rested' };
/** A summer trail: how wide its strip is taken to be, what a metre of it costs to cut and mark, and the pitches at which it is graded. */
export const TRAIL_WIDTH = 6;
export const TRAIL_COST_PER_M = 9;
export const TRAIL_LIMITS = [0.12, 0.22, 0.36];
/**
 * A cross-country track: a trail laid on gentle ground, wide enough for a machine to set two
 * tracks in the snow. What a metre of it costs to level and mark; the steepest it may be, and the
 * pitches at which it is graded (thin skis with no edges: what a walker strolls up is a climb); the
 * snow it needs before the tracks can be set, cm, on what share of it, and the share at which it
 * is given up again; and what setting the tracks costs each morning it is open, EUR a metre.
 */
export const TRACK_COST_PER_M = 13;
export const TRACK_STEEPEST = 0.17;
export const TRACK_LIMITS = [0.05, 0.09, 0.13];
export const TRACK_SNOW = 10;
export const TRACK_FROM = 0.9;
export const TRACK_UNTIL = 0.7;
export const TRACK_SET_PER_M = 0.1;
/** How hard a cross-country track is, by its steepest climb or fall: 0 level .. 3 for the fit. */
export function trackClass(grade: number): number {
  return grade < TRACK_LIMITS[0] ? 0 : grade < TRACK_LIMITS[1] ? 1 : grade < TRACK_LIMITS[2] ? 2 : 3;
}
/** How far to the side of a piste's middle the bikes' line runs, `s` metres down it: it swings from side to side as a flow trail does. */
export function bikeLineOffset(s: number, width: number): number {
  return Math.sin(s / 21) * Math.min(Math.max(2, width / 2 - 6), 9);
}
/** and on a path shared with walkers the bikes keep a narrow line of their own that wanders a little */
export function sharedLineOffset(s: number): number {
  return Math.sin(s / 14) * 0.7;
}
/** Shaping a piste or a path for bikes (berms, rollers, drains, signs), EUR a metre, once; and what a day's upkeep of a bike trail and of a footpath costs a metre in summer. */
export const BIKE_FIT_PER_M = 12;
export const BIKE_UPKEEP_PER_M = 0.15;
export const PATH_UPKEEP_PER_M = 0.03;
/** How hard a path is, by how steeply it climbs or falls: 0 a stroll .. 3 a scramble. */
export function trailClass(grade: number): number {
  return grade < TRAIL_LIMITS[0] ? 0 : grade < TRAIL_LIMITS[1] ? 1 : grade < TRAIL_LIMITS[2] ? 2 : 3;
}

export interface Run extends RunPlan {
  id: number;
  name: string;
  /** what it is in summer: a footpath, a bike trail, both, or rested */
  summerUse: SummerUse;
  /** a summer trail: a narrow path, not a piste; walked both ways, and never seen by anything that deals in snow */
  trail?: boolean;
  /** a cross-country track: the share of it that has the snow for tracks to be set, as of the last look */
  trackReady?: number;
  /** it has been shaped for bikes once: turning it back into a bike trail costs nothing more */
  bikeFit?: boolean;
  /** groomed (if the machines get to it), or left as it falls */
  groom: boolean;
  /** how worn the surface has to be before the machines come: 1 every night, 0.8 or 0.7 only once it has fallen below that */
  groomAt: number;
  /** shut by the owner: nobody is sent down it, though anyone left above with no other way still comes down */
  closed: boolean;
  /** its switch was thrown for today only: the rule and the shut it goes back to at the next morning's look */
  back?: { rule: RunRule; closed: boolean };
  /** the share of it that has the snow the owner asks for before it opens (the rule's own depth, which may be more than can be skied) */
  ready?: number;
  /** who decides what it is from day to day: its snow, or the owner */
  rule: RunRule;
  /** what it is today: decided each morning, and when its rule is changed */
  use: RunUse;
  /** the share of its length with the snow to be skied, and the share with snow lying on it at all, as last looked at */
  cover: number;
  white: number;
  /**
   * The same as the snow lies now, kept with the picture of the snow and not only at the morning's
   * look: the share of it with the snow to be skied, how many stretches of it have too little, how
   * many metres they come to, and where the longest of them starts and how long it is, m from the top.
   */
  coverNow?: number;
  gaps?: number;
  bareLength?: number;
  gapAt?: number;
  gapLength?: number;
  /** where it is roped off for lack of snow: stretches in metres from the top, from the last look at the ropes */
  roped?: [number, number][];
  /** how good the surface is now: 1 fresh corduroy, 0 chopped to moguls; kept by the grooming simulation */
  surface: number;
  /** the surface was lightly smoothed when the run was built */
  smooth: boolean;
  /** a bench was cut for it where the hillside tilts across the run */
  bench: boolean;
  rect: Rect;
  /** snow cannons are fitted along it, and whether they may run */
  cannons: boolean;
  snowOn: boolean;
  /** the stretch the cannons cover, in metres down the run from its top: the whole run unless chosen otherwise */
  gunFrom: number;
  gunTo: number;
  /** floodlights stand along it, and whether they are switched on in the evening */
  lights: boolean;
  lightsOn: boolean;
  /** something laid out on it: a snow park, a children's fun slope, a race course, an evening toboggan run */
  feature?: RunFeatureId;
  /** machine-made snow lying on it, cm */
  made: number;
  /** snow spread on it from a depot's heap, cm, and the stretch it lies on, in metres down the run from its top (no cannons are needed for it: it is carried and spread, not blown) */
  kept: number;
  keptFrom: number;
  keptTo: number;
  // what the weather has made of it; kept by the running game
  /** snow at its barest point, cm, machine-made included */
  snow: number;
  /** how far down the run that point is, m; the snow at the top of the run and the mean along it, cm */
  snowAt: number;
  snowTop: number;
  snowMean: number;
  /**
   * Where there is too little snow to ski, for each point down the line: 1 roped off at the
   * morning's look, 2 walked across, 3 closed at an hourly look since (4: and bare to the ground),
   * where only those come down who are above it with no other way.
   */
  bare: Uint8Array | null;
  /** fresh untracked snow on it, cm */
  powder: number;
  /** 0 firm .. 1 slush */
  slush: number;
  /** 0 good cover .. 1 stones showing, on the worst stretch still open */
  thin: number;
  /** metres of it shut for lack of snow */
  shutLength: number;
  /** metres of it with no snow on a run the owner keeps open: walked, with the skis on the shoulder */
  walked: number;
  /** the view along it, 0..1: the mean of what is seen from the piste */
  scenery: number;
  /** its cannons are making snow at this moment */
  making: boolean;
}

/** Below this depth of snow, cm, a stretch of run is shut; above the second figure the cover is good. */
export const SNOW_MIN = 8;
export const SNOW_GOOD = 26;

/** How many day visitors' cars a further car park takes (the first, or the village itself, takes more). */
export const PARKING_MORE = 900;
/** And the village's own car park and lanes, or the first car park where that is the way in. */
export const PARKING_MAIN = 1500;
/** What a car can be asked to pay for the day, EUR; and how many people a car brings on average. */
export const PARKING_FEES = [0, 4, 8, 12];
export const PER_CAR = 2.4;
/** Where full cars park free, people share: more of them to a car, and so to a place. */
export const PER_CAR_SHARED = 2.9;
/** The share of cars that come full once that saves the fee. */
export const FULL_CARS = 0.35;
/** A car park further than this from the village or another car park is not walked to, m. */
export const GATE_STROLL = 420;
/** From a car park people walk to a lift station within this distance, m. */
export const GATE_WALK = 330;

/**
 * How visitors get here, and between the places they arrive at: the owner's arrangements.
 * Everything here costs or earns by the day and can be changed at any time.
 */
export interface Transport {
  /** ski buses on the line along the valley road, between the car parks and the village: 0 none .. `BUS_MOST` */
  buses: number;
  /** what a car pays to stand for the day: an index into PARKING_FEES */
  fee: number;
  /** cars that come full park free */
  fullFree: boolean;
  /** a bus from the towns down the valley, morning and afternoon */
  valleyBus: boolean;
  /** the train ticket and the day pass sold as one */
  rail: boolean;
  /** coaches sent by tour operators at the weekend */
  coaches: boolean;
  /** a field rented down the valley, off the map, with a shuttle up */
  parkRide: boolean;
}
/** The most ski buses that can be put on the line: with several car parks far apart, three were far too few. */
export const BUS_MOST = 12;
export const TRANSPORT = {
  /** one ski bus: driver and fuel for a day, seats, m/s on the valley road, seconds at a stop */
  bus: { perDay: 210, seats: 50, speed: 12, dwell: 24 },
  /** the bus from the valley towns: what it costs a day, and the most it brings */
  valleyBus: { perDay: 340, brings: 220, share: 0.1 },
  /** rail and pass in one: the cut in the pass for those who come by train, and the most it brings */
  rail: { discount: 0.2, brings: 180, share: 0.08 },
  /** coaches at the weekend: the group rate, and the most a day brings */
  coaches: { discount: 0.3, brings: 160, share: 0.16 },
  /** the rented field: rent and shuttle a day, and the day visitors whose cars it takes */
  parkRide: { perDay: 280, places: 600 },
};

/** One of the places visitors arrive at and leave from: the village, or a car park of its own. */
export interface WayIn {
  /** the car park's number; -1 for the village (or for the first car park, where that is where the resort begins) */
  id: number;
  building: Building | null;
  name: string;
  x: number;
  z: number;
  /** day visitors whose cars find room here */
  places: number;
  /** the bus stop: the nearest point of the valley road and how far along the road it lies (NaN where there is no road near) */
  s: number;
  sx: number;
  sz: number;
  /** m of road the bus turns in on to get here from the valley road: a car park that stands off it (0 for a stop on the road) */
  turnIn: number;
}

/** The ski bus's line: its stops in order along the road, and how long people wait and ride. */
export interface BusLine {
  /** `way` is the index into `waysIn()`; `more`: seconds a call here takes beyond the usual, up the road to a car park and back */
  stops: { way: number; s: number; x: number; z: number; more: number }[];
  buses: number;
  /** metres from the first stop to the last */
  length: number;
  /** seconds for one bus to go there and back */
  round: number;
  /** seconds a passenger waits on average */
  wait: number;
}
/** Half the width of the valley road's carriageway, m; and half the length and depth of a car park's lot. */
export { ROAD_HALF };
export const PARKING_LOT = { hx: 30.5, hz: 21.8 };
/** the steepest ground a car park can be terraced into; and the earth a lot on easy ground takes, which is in its price, m³ */
export const PARKING_STEEPEST = 0.35;
const PARKING_EARTH_FREE = 6000;

/**
 * The colours of the snow on the pistes on the Snow map: centimetres and colour. Pink where there
 * is too little to ski well, near white at what skis well, green the deeper it lies.
 */
export const PISTE_SNOW: [number, string][] = [
  [0, '#a80f58'],
  [SNOW_MIN, '#e2468f'],
  [17, '#f6a9c8'],
  [SNOW_GOOD, '#fbf4ee'],
  [45, '#b9e3a1'],
  [80, '#4bab5a'],
  [150, '#0f5f38'],
];
/** Where a depth sits along that scale, 0..1: the low end is stretched, since that is where it matters. */
export const PISTE_SNOW_AT = (cm: number): number => Math.sqrt(Math.max(0, Math.min(150, cm)) / 150);
/** How thin the cover is, 0 good .. 0.6 the least a run may open with .. 1 none: what the picture of the run is drawn from. */
export const thinOf = (cm: number): number => (cm >= SNOW_GOOD ? 0 : cm >= SNOW_MIN ? (0.6 * (SNOW_GOOD - cm)) / (SNOW_GOOD - SNOW_MIN) : 0.6 + (0.4 * (SNOW_MIN - Math.max(0, cm))) / SNOW_MIN);

/** What floodlights along a run cost, per metre of its length, and their power for an hour of an evening. */
export const LIGHT_COST_PER_M = 44;
export const LIGHT_POWER_PER_M = 0.11;
/** What fitting snow cannons along a run costs, per metre of its length. */
export const CANNON_COST_PER_M = 26;
/** Depth of machine snow the cannons build up to and then hold, cm. */
export const CANNON_TARGET = 45;
/** Sideways tilt at which a run that is "cut in" starts to get a bench, and from which the bench is cut in full. */
const BENCH_FROM = 0.11;
const BENCH_FULL = 0.19;
/** A bench is cut and filled across its own width: the earth is pushed a few metres, not hauled, so it costs less a cubic metre than other earthwork. */
export const BENCH_COST = 1.3;
/** The tilt across that a bench leaves: enough for water to run off, little enough for anyone to ski. */
const BENCH_LEAVES = 0.08;
/** The deepest cut or fill a bench may take, metres. */
const BENCH_DEEPEST = 9;
/** A click this close to a lift's line puts a new mid-station on the line itself, metres. */
export const STATION_SNAP = 22;
/** Building on a line that is standing costs more than building it new. */
const STATION_WORK = 1.15;
/** the share of a building's circle that is the building itself: nothing else may stand in it */
const BUILD_CORE = 0.78;
/** how far in front of a bathing beach's middle the water's edge lies: the sand runs down to it and the jetty stands in the lake */
const LIDO_EDGE = 5.5;
/** metres a zip line's wire has to hang over a coaster's rail where they cross */
const WIRE_OVER_RAIL = 7;
/** moving a building costs this share of building it */
const MOVE_SHARE = 0.08;
/** Euros a hectare for each centimetre of machine snow: water, power and the night shift. */
export const SNOW_COST = 14;

/** Where one run meets another: skiers can change runs there. */
export interface RunLink {
  /** the other run */
  run: Run;
  /** this run starts on the other, ends on it, or passes over it */
  kind: 'start' | 'end' | 'cross';
  /** sample along this run, and along the other */
  at: number;
  on: number;
}

export interface TowerSpec {
  x: number;
  /** ground height at the tower */
  y: number;
  z: number;
  /** cable height above the ground */
  height: number;
  /** unit vector along the line where the tower stands */
  ux: number;
  uz: number;
}

/** A station of a lift: the two ends, and any mid-stations between them, where people get on and off and the line may bend. */
export interface LiftStation {
  x: number;
  /** the station floor */
  y: number;
  z: number;
  /** unit vector of the line as it arrives (for the base station: as it leaves) */
  inx: number;
  inz: number;
  /** unit vector of the line as it leaves (for the top station: as it arrives) */
  outx: number;
  outz: number;
}

/** auto: stops and starts with the wind. open, closed: the owner's own switch. */
export type LiftMode = 'auto' | 'open' | 'closed';

/**
 * One stretch of a lift, from a station to the next. Every lift has them; on a gondola with a
 * mid-station each is a loop of its own, so one can stand still for wind, or be shut by the owner,
 * while the others run.
 */
export interface LiftSection {
  /** metres along the line where it starts and ends */
  from: number;
  to: number;
  /** how much of the general wind reaches this stretch's worst 80 m */
  exposure: number;
  /** gusts on it now, km/h */
  windNow: number;
  /** shut by the owner, by itself */
  shut: boolean;
  status: 'running' | 'wind' | 'closed';
}

/** Can this lift run in parts? A gondola or 3S with a mid-station: cabins leave the rope in every station. */
export const runsInParts = (l: { type: LiftTypeId; stations: unknown[] }): boolean => LIFT_TYPES[l.type].family === 'cabin' && l.stations.length > 2;

/** Do all the stretches between two stations of a lift run? */
export function sectionsRun(l: Lift, s0: number, s1: number): boolean {
  if (l.status !== 'running') return false;
  for (let i = Math.min(s0, s1); i < Math.max(s0, s1); i++) if (l.sections[i] && l.sections[i].status !== 'running') return false;
  return true;
}

/** The share of a lift's length that is turning now. */
export function runningShare(l: Lift): number {
  if (l.status !== 'running') return 0;
  let on = 0;
  for (const s of l.sections) if (s.status === 'running') on += s.to - s.from;
  return l.length > 0 ? Math.min(1, on / l.length) : 1;
}

/** What to call a stretch of a lift with `n` of them: "lower section", "upper section", "section 2 of 3". */
export function sectionName(k: number, n: number): string {
  if (n === 2) return k === 0 ? 'lower section' : 'upper section';
  return k === 0 ? 'bottom section' : k === n - 1 ? 'top section' : n === 3 ? 'middle section' : `section ${k + 1} of ${n}`;
}

export interface LiftPlan {
  type: LiftTypeId;
  /** base station, any mid-stations, top station */
  stations: LiftStation[];
  /** the first and last of `stations` */
  base: LiftStation;
  top: LiftStation;
  towers: TowerSpec[];
  /** how many of the towers stand on each straight stretch, in order */
  spans: number[];
  /** how much of the general wind reaches the line's worst stretch (1 = open mid-mountain ground) */
  exposure: number;
  /** share of a season the bare lift would stand still for wind */
  windShut: number;
  length: number;
  rise: number;
  rideTime: number;
  capacity: number;
  forestArea: number;
  cost: number;
  issues: string[];
  notes: string[];
}

export interface Lift extends LiftPlan {
  id: number;
  name: string;
  rect: Rect;
  /** extras fitted since it was built */
  addons: AddonId[];
  mode: LiftMode;
  /** what it is doing now: running, stopped by wind, or switched off */
  status: 'running' | 'wind' | 'closed';
  /** carries people without skis, up and down (chairs and cabins only; a drag lift never does) */
  summer: boolean;
  /** nobody could use it today (nothing it leads to is open for anyone it carries): on automatic it stands by, and costs nothing */
  idle: boolean;
  /** on automatic it runs every day, or only at weekends and in holiday weeks */
  days?: 'busy';
  /** today is not one of its days: on automatic it rests */
  resting?: boolean;
  /** its switch was thrown for today only: the mode it goes back to at the next morning's look */
  back?: LiftMode;
  /** how hard the owner has it run: full, half, a third, or by the queue */
  pace: LiftPace | 'auto';
  /** the pace it runs at now: `pace`, unless that is 'auto' */
  paceNow: LiftPace;
  /** its stretches from station to station, in order */
  sections: LiftSection[];
  /** gusts on its worst stretch now, km/h */
  windNow: number;
  /** share of the seats going up that are taken, 0..1; set by the people simulation */
  load?: number;
}

/** Places to eat on the mountain, places to stay at its foot, things to do after skiing, and the buildings the resort is run from. */
export type BuildingKind =
  | 'kiosk' | 'hut' | 'restaurant' | 'chalets' | 'guesthouse' | 'hotel' | 'grand' | 'apres' | 'rink' | 'spa' | 'view' | 'patrol' | 'garage' | 'workshop' | 'blast' | 'parking' | 'shop'
  | 'lido' | 'ropes' | 'coaster' | 'zip' | 'ferrata' | 'launch'
  | 'tickets' | 'kinder' | 'meeting' | 'reservoir' | 'depot' | 'staff' | 'supply' | 'bridge' | 'chapel' | 'igloo';
/** How far out from where it stands a viewing platform's walkway reaches, metres: its middle and its head. */
const WALKWAY = [9, 18];
export const BUILDING_ORDER: BuildingKind[] = ['kiosk', 'hut', 'restaurant', 'chalets', 'guesthouse', 'hotel', 'grand', 'igloo', 'apres', 'rink', 'spa', 'kinder', 'lido', 'ropes', 'coaster', 'zip', 'ferrata', 'launch', 'view', 'bridge', 'chapel', 'tickets', 'meeting', 'staff', 'supply', 'reservoir', 'depot', 'patrol', 'garage', 'workshop', 'blast', 'parking'];
/** Things to do without skis: what a summer's day is made of beside the paths. */
export const SUMMER_FUN: BuildingKind[] = ['lido', 'ropes', 'coaster', 'zip', 'ferrata', 'launch'];
export type BuildingGroup = 'eat' | 'stay' | 'fun' | 'summer' | 'sights' | 'works' | 'run';
/** The kinds as the building tool offers them: what for, then which. Within a group they run from small to big. */
export const BUILDING_GROUPS: { id: BuildingGroup; label: string; kinds: BuildingKind[] }[] = [
  { id: 'eat', label: 'Food', kinds: ['kiosk', 'hut', 'restaurant'] },
  { id: 'stay', label: 'Beds', kinds: ['chalets', 'guesthouse', 'hotel', 'grand', 'igloo'] },
  { id: 'fun', label: 'Fun', kinds: ['apres', 'rink', 'spa', 'kinder'] },
  { id: 'summer', label: 'Summer', kinds: ['lido', 'ropes', 'coaster', 'zip', 'ferrata', 'launch'] },
  { id: 'sights', label: 'Sights', kinds: ['view', 'bridge', 'chapel'] },
  { id: 'works', label: 'Works', kinds: ['tickets', 'meeting', 'staff', 'supply', 'reservoir', 'depot'] },
  { id: 'run', label: 'Service', kinds: ['parking', 'patrol', 'garage', 'workshop', 'blast'] },
];

export interface BuildingType {
  id: BuildingKind;
  name: string;
  short: string;
  blurb: string;
  /** food: lunch on the mountain; beds: a night; fun: something to do; service: the resort's own crews */
  role: 'food' | 'beds' | 'fun' | 'service';
  /** seats at the tables, beds, or visitors a day; none for a service building */
  places: number;
  /** what a guest spends there at ordinary prices: a meal, a night, an entry */
  spend: number;
  cost: number;
  /** wages on a day it is open */
  staffPerDay: number;
  /** half the footprint, metres */
  radius: number;
  /** a bar: people stop for a drink on their way home, not for lunch */
  drink?: boolean;
  /** how much fuller it keeps the resort's beds, as a share */
  draw?: number;
  /** open in summer only: shut, unstaffed and unvisited while the snow lies; or in winter only */
  season?: 'summer' | 'winter';
}

/** Has tables that guests on the mountain walk or ski to. */
export const servesGuests = (t: BuildingType): boolean => t.role === 'food' || !!t.drink;

export const BUILDING_TYPES: Record<BuildingKind, BuildingType> = {
  kiosk: { id: 'kiosk', name: 'Snack bar', short: 'Snack bar', blurb: 'A hatch, a few deckchairs and an umbrella. Drinks and sausages for people who do not want to stop for long.', role: 'food', places: 36, spend: 7, cost: 45_000, staffPerDay: 280, radius: 8 },
  hut: { id: 'hut', name: 'Mountain hut', short: 'Hut', blurb: 'A timber hut with a sun terrace: soup, dumplings, a stove to warm up at. The heart of a ski day.', role: 'food', places: 110, spend: 15, cost: 160_000, staffPerDay: 850, radius: 12 },
  restaurant: { id: 'restaurant', name: 'Summit restaurant', short: 'Restaurant', blurb: 'A big panorama restaurant. It needs a lift station beside it to bring up everything it sells.', role: 'food', places: 260, spend: 22, cost: 420_000, staffPerDay: 1_900, radius: 17 },
  guesthouse: { id: 'guesthouse', name: 'Guesthouse', short: 'Guesthouse', blurb: 'A family guesthouse. Its guests ski every day of their stay, whatever the weather does.', role: 'beds', places: 44, spend: 58, cost: 200_000, staffPerDay: 400, radius: 12 },
  hotel: { id: 'hotel', name: 'Hotel', short: 'Hotel', blurb: 'A proper hotel with a spa. Many beds, well-off guests, and wages to match.', role: 'beds', places: 130, spend: 85, cost: 620_000, staffPerDay: 1_500, radius: 17 },
  chalets: { id: 'chalets', name: 'Chalets', short: 'Chalets', blurb: 'Three small chalets let by the week. Few beds, but their guests pay well for a place of their own.', role: 'beds', places: 18, spend: 115, cost: 110_000, staffPerDay: 150, radius: 13 },
  grand: { id: 'grand', name: 'Grand hotel', short: 'Grand hotel', blurb: 'A grand hotel with two wings and a tower. It fills only when the resort has a name and there is something to do in the evening.', role: 'beds', places: 300, spend: 125, cost: 1_600_000, staffPerDay: 3_900, radius: 25 },
  apres: { id: 'apres', name: 'Après-ski bar', short: 'Après bar', blurb: 'An umbrella bar with music at the foot of the runs. People on their way home stop for a drink, and leave in a better mood.', role: 'fun', drink: true, places: 80, spend: 11, cost: 130_000, staffPerDay: 420, radius: 11, draw: 0.05 },
  rink: { id: 'rink', name: 'Ice rink', short: 'Ice rink', blurb: 'A rink with a hut for skates and hot punch, lit in the evening. Something for the guests in your beds to do after skiing, and for those who do not ski at all.', role: 'fun', places: 240, spend: 7, cost: 90_000, staffPerDay: 180, radius: 16, draw: 0.07 },
  spa: { id: 'spa', name: 'Thermal baths', short: 'Baths', blurb: 'Warm pools under the open sky and a glass hall. Fullest on the days the weather keeps people off the mountain, and a reason to stay a week.', role: 'fun', places: 420, spend: 22, cost: 700_000, staffPerDay: 1_300, radius: 22, draw: 0.14 },
  lido: { id: 'lido', name: 'Bathing beach', short: 'Beach', blurb: 'Sand, a jetty with a diving tower, rowing boats for hire. On a warm day half the valley comes to the lake; in winter it is shut and the lake is ice.', role: 'fun', season: 'summer', places: 500, spend: 8, cost: 110_000, staffPerDay: 260, radius: 16, draw: 0.05 },
  ropes: { id: 'ropes', name: 'Rope course', short: 'Ropes', blurb: 'Bridges, nets and wires between tall poles in the forest, and a hut that hands out the harnesses. A morning for families, in summer.', role: 'fun', season: 'summer', places: 180, spend: 24, cost: 120_000, staffPerDay: 330, radius: 14, draw: 0.03 },
  coaster: { id: 'coaster', name: 'Mountain coaster', short: 'Coaster', blurb: 'Sleds on a rail that loops down the hillside, the brake in the rider\'s own hand. It runs all year, and is fullest in summer.', role: 'fun', places: 600, spend: 9, cost: 380_000, staffPerDay: 420, radius: 15, draw: 0.05 },
  zip: { id: 'zip', name: 'Zip line', short: 'Zip line', blurb: 'A tower and two wires out over the drop: a minute of flying, strapped in a harness. It needs the ground to fall away in front of it.', role: 'fun', places: 260, spend: 28, cost: 260_000, staffPerDay: 360, radius: 9, draw: 0.03 },
  ferrata: { id: 'ferrata', name: 'Via ferrata', short: 'Via ferrata', blurb: 'An iron way up a rock face: rungs, a wire to clip into, and a hut that hires out helmet and harness. For the sure-footed, in summer.', role: 'fun', season: 'summer', places: 120, spend: 18, cost: 70_000, staffPerDay: 140, radius: 11, draw: 0.02 },
  launch: { id: 'launch', name: 'Paragliding launch', short: 'Launch', blurb: 'A matted ramp high over the valley, a windsock, and pilots who take passengers. On a fine day the sky above the resort fills with wings.', role: 'fun', places: 40, spend: 120, cost: 60_000, staffPerDay: 300, radius: 10, draw: 0.02 },
  view: { id: 'view', name: 'Viewing platform', short: 'Platform', blurb: 'A steel walkway out over the drop, by a station high on the mountain. People who do not ski buy a ride up to stand on it; in summer it is a reason to come at all.', role: 'fun', places: 400, spend: 14, cost: 140_000, staffPerDay: 90, radius: 9, draw: 0.03 },
  parking: { id: 'parking', name: 'Car park', short: 'Car park', blurb: 'A lot with a ticket hut and a bus stop, and a road in from the valley road: within the price beside it, paid for by the metre further off, dearly up a mountainside. Each car park is a way in of its own: a lift and a run beside it make a second beginning.', role: 'service', places: 0, spend: 0, cost: 60_000, staffPerDay: 140, radius: 27 },
  patrol: { id: 'patrol', name: 'Rescue station', short: 'Rescue', blurb: 'A ski patrol room with a sled, a snowmobile and a landing pad. Someone hurt nearby is reached in minutes instead of waiting for the helicopter.', role: 'service', places: 0, spend: 0, cost: 90_000, staffPerDay: 220, radius: 11 },
  garage: { id: 'garage', name: 'Snowcat garage', short: 'Garage', blurb: 'A shed for the snowcats up on the mountain, with fuel and a pit. The machines start the night beside the runs instead of driving up from the village.', role: 'service', places: 0, spend: 0, cost: 60_000, staffPerDay: 0, radius: 13 },
  blast: { id: 'blast', name: 'Avalanche post', short: 'Avalanche', blurb: 'The avalanche commission and its blasting team: a hut, a store of charges, a launcher and a weather mast. Before the lifts open, and again whenever a snowfall loads them, they shoot the slopes above your runs, while the slides are still small and nobody is under them.', role: 'service', places: 0, spend: 0, cost: 110_000, staffPerDay: 380, radius: 11 },
  shop: { id: 'shop', name: 'Sports shop', short: 'Sports shop', blurb: 'Skis and boots for hire, edges ground while you wait. A villager\'s own business: it takes the hire trade the resort does not, and shares it where the resort has a rental of its own.', role: 'service', places: 0, spend: 0, cost: 90_000, staffPerDay: 0, radius: 10 },
  tickets: { id: 'tickets', name: 'Ticket hall', short: 'Ticket hall', blurb: 'A hall at the foot of the lift: tills, pass machines, heated lockers and a boot room. People leave shoes and bags, and start the day without queueing at a hatch in the cold.', role: 'service', places: 0, spend: 0, cost: 85_000, staffPerDay: 190, radius: 11 },
  kinder: { id: 'kinder', name: 'Children\'s area', short: 'Kinderland', blurb: 'A fenced snow garden by the lifts: a carousel, a little igloo, painted animals and a warm room. Parents leave the children for a lesson or a morning; with a conveyor lift beside it, it is where a family\'s skiing begins.', role: 'fun', season: 'winter', places: 160, spend: 12, cost: 70_000, staffPerDay: 260, radius: 15, draw: 0.02 },
  meeting: { id: 'meeting', name: 'Ski-school meeting place', short: 'Meeting place', blurb: 'Flags, numbered posts and a shelter where the classes gather. The school is found without asking, and sells more lessons for it.', role: 'service', places: 0, spend: 0, cost: 28_000, staffPerDay: 0, radius: 8 },
  reservoir: { id: 'reservoir', name: 'Snowmaking reservoir', short: 'Reservoir', blurb: 'A lined pond with a pump house, filled from the snowmelt. The cannons draw on it instead of buying water in winter: their snow costs two fifths less and comes a quarter faster. In summer people swim in it.', role: 'service', places: 220, spend: 4, cost: 260_000, staffPerDay: 60, radius: 26 },
  depot: { id: 'depot', name: 'Snow depot', short: 'Snow depot', blurb: 'A long heap of last winter\'s snow under sawdust and fleece. When the frost comes back in autumn it is spread on the runs around it, cannons or none, and they can be skied before the first snow lies.', role: 'service', places: 0, spend: 0, cost: 55_000, staffPerDay: 0, radius: 15 },
  staff: { id: 'staff', name: 'Staff house', short: 'Staff house', blurb: 'Rooms and a canteen for the people who work here. Staff who can live in the resort stay for the season, and every crew costs less to keep.', role: 'service', places: 0, spend: 0, cost: 190_000, staffPerDay: 0, radius: 13 },
  supply: { id: 'supply', name: 'Supply depot', short: 'Supply depot', blurb: 'A loading hall on the road at a valley station: goods come by the lorry, are sorted and go up in full loads. Everything the huts and hotels up the mountain sell costs less to bring to them.', role: 'service', places: 0, spend: 0, cost: 110_000, staffPerDay: 150, radius: 13 },
  bridge: { id: 'bridge', name: 'Suspension bridge', short: 'Bridge', blurb: 'A footbridge of cable and planks hung across a gully. People come to walk out over the drop, and it is on every postcard afterwards.', role: 'fun', places: 700, spend: 6, cost: 240_000, staffPerDay: 80, radius: 7, draw: 0.04 },
  chapel: { id: 'chapel', name: 'Summit chapel', short: 'Chapel', blurb: 'A small chapel of stone and shingles where the view is widest. Nobody pays to see it; it is what walkers aim for, and where the resort\'s pictures are taken.', role: 'fun', places: 300, spend: 0, cost: 38_000, staffPerDay: 0, radius: 6, draw: 0.02 },
  igloo: { id: 'igloo', name: 'Igloo village', short: 'Igloos', blurb: 'Five igloos round an ice bar, built anew every winter. A night in one is dear and booked out; it stands while the snow does, and melts in a thaw.', role: 'beds', season: 'winter', places: 16, spend: 165, cost: 95_000, staffPerDay: 520, radius: 14 },
  workshop: { id: 'workshop', name: 'Lift workshop', short: 'Workshop', blurb: 'Your own fitters and a store of spare parts. The upkeep of every lift falls by a third.', role: 'service', places: 0, spend: 0, cost: 90_000, staffPerDay: 160, radius: 12 },
};

/** Minutes after which a helicopter is called for someone hurt, instead of waiting for the patrol's sled. */
export const HELICOPTER_AFTER = 18;
/** What a rescue costs the resort: by the patrol's sled, and by helicopter. */
export const SLED_COST = 120;
export const HELICOPTER_COST = 1_500;
/** Beyond this distance from a depot the snowcats lose part of the night to driving, m. */
export const DEPOT_NEAR = 1000;
/** Share of the lifts' upkeep a workshop saves. */
export const WORKSHOP_SAVING = 1 / 3;
/** How much more a view at its best adds to the price of a lunch and of a room, as a share. */
export const VIEW_MEAL = 0.25;
export const VIEW_ROOM = 0.3;
/** From this figure a place counts as open to the sunset. */
export const SUNSET_OPEN = 0.55;
/** What a view is worth, 0..1: nothing below "pleasant", everything at "breathtaking". */
export const viewBonus = (view: number): number => Math.max(0, Math.min(1, (view - 0.25) / 0.6));
/** Beds under the roof of a hut or a restaurant away from the road. */
export const DORM_BEDS: Partial<Record<BuildingKind, number>> = { hut: 24, restaurant: 36 };
/** A night in a hut's dormitory with supper and breakfast, euros at ordinary prices. */
export const DORM_RATE = 58;

/**
 * How the sun terrace of a building of this size is laid out, in metres from its centre: rows of
 * benches running across, the first just in front of the building. The models and the people agree on it.
 */
export function terraceSeats(radius: number, more = false): { cols: number; rows: number; out(row: number): number; across(col: number): number } {
  const cols = Math.max(3, Math.floor((2 * radius - 5) / 2.1));
  // (a bigger terrace is a second table of benches further out)
  const rows = Math.max(2, Math.floor((radius - 2.5) / 2.2)) + (more ? 2 : 0);
  return { cols, rows, out: (row) => 2 + row * 2.2, across: (col) => (col - (cols - 1) / 2) * 2.1 };
}

/** How a building gets its supplies: the cheaper the better. */
export type Supply = 'road' | 'lift' | 'snowcat' | 'helicopter';
/** What delivery adds to the cost of everything sold, as a share of sales. */
export const SUPPLY_COST: Record<Supply, number> = { road: 0, lift: 0.03, snowcat: 0.09, helicopter: 0.26 };

/** Whether a building has something added to it. */
export const hasExtra = (b: { extras?: ExtraId[] }, x: ExtraId): boolean => !!b.extras && b.extras.includes(x);
/** Seats at a building's tables (or its beds, or the visitors it has room for in a day), with what has been added. */
export function seatsOf(b: { kind: BuildingKind; extras?: ExtraId[] }): number {
  const t = BUILDING_TYPES[b.kind];
  if (t.role !== 'food') return t.places;
  return Math.round(t.places * (1 + (hasExtra(b, 'terrace') ? TERRACE_SEATS : 0) + (hasExtra(b, 'porch') ? PORCH_SEATS : 0)));
}
/** Wages on a day it is open: the house's own crew by how it serves, and the people its extras need. */
export function wagesOf(b: { kind: BuildingKind; extras?: ExtraId[]; service?: Service }): number {
  const t = BUILDING_TYPES[b.kind];
  let w = t.staffPerDay * (b.service === 'self' ? SELF_SERVICE.wages : 1);
  for (const x of b.extras ?? []) w += t.staffPerDay * EXTRAS[x].wageShare + EXTRAS[x].wages;
  return Math.round(w);
}
/** What a guest spends there against the kind's ordinary figure: less at a counter, more with a bar on the terrace. */
export function spendFactor(b: { extras?: ExtraId[]; service?: Service }): number {
  return (b.service === 'self' ? SELF_SERVICE.spend : 1) * (1 + (hasExtra(b, 'umbrella') ? UMBRELLA_SPEND : 0));
}
/** Beds under the roof of a hut or a restaurant. */
export function dormBedsOf(b: { kind: BuildingKind; extras?: ExtraId[] }): number {
  const beds = DORM_BEDS[b.kind] ?? 0;
  return beds ? beds + (hasExtra(b, 'dorm') ? DORM_WING_BEDS : 0) : 0;
}
/** What adding something to a building costs. */
export function extraCost(kind: BuildingKind, x: ExtraId): number {
  const t = BUILDING_TYPES[kind];
  const raw = x === 'solar' ? t.radius * t.radius * SOLAR_COST : t.cost * EXTRAS[x].share + EXTRAS[x].flat;
  return Math.max(1000, Math.round(raw / 1000) * 1000);
}
/** What changing how a hut serves costs: a new kitchen line and a refitted room. */
export const serviceCost = (kind: BuildingKind): number => Math.round((BUILDING_TYPES[kind].cost * SELF_SERVICE.refit) / 1000) * 1000;

/** What the things laid out on the runs and built at the lifts bring: more visitors of each ability, more walkers in summer. */
export interface Boosts {
  skiers: [number, number, number, number];
  walkers: number;
}

export interface BuildingPlan {
  kind: BuildingKind;
  x: number;
  /** floor height */
  y: number;
  z: number;
  /** turned so the terrace looks down the hill, radians about the vertical */
  rot: number;
  cost: number;
  supply: Supply;
  /** what brings the supplies, in words */
  supplier: string;
  /** the run it stands beside (-1 for none) and the sample of that run nearest the door */
  runId: number;
  runAt: number;
  /** a lift station within a short walk: the lift's id and which station, or -1 */
  liftId: number;
  station: number;
  /** guests can ski to the door */
  skiIn: boolean;
  /** the view from here, 0..1, and how good a place it is to watch the sun go down from: both from the map's own shape */
  view: number;
  sunset: number;
  /** a car park: the road in to it from the valley road (none where it has not been worked out: a plan that only looks at what stands) */
  drive?: DrivePlan | null;
  issues: string[];
  notes: string[];
}

export interface Building extends BuildingPlan {
  id: number;
  name: string;
  open: boolean;
  /** 0 cheap, 1 ordinary, 2 dear */
  price: number;
  /** a villager's own business: it stands on the map and takes guests, but its money is not the resort's */
  owner?: 'village';
  /** the family that runs it */
  family?: string;
  /** days of building still to go: a building site until it reaches nought */
  site?: number;
  /** what has been added to it since it was built */
  extras?: ExtraId[];
  /** how a hut serves: at the table unless it has been refitted for trays */
  service?: Service;
  /** an igloo village that the thaw has taken: nobody sleeps there until it is built again */
  melted?: boolean;
  /** a hut or bar with a door that nobody can get to today: no open run, path or running lift leads there */
  idle?: boolean;
  /** somebody could get to it at some time today (so its crew came up, and is paid for the day) */
  reached?: boolean;
  /** a snow depot: its heap lies under its cover, ready to be spread; and the freezing mornings it has seen since the end of summer */
  heap?: boolean;
  frosts?: number;
}

const HUT_NAMES = ['Almhütte', 'Hirschenalm', 'Zirbenhütte', 'Jausenstation', 'Bergrast', 'Enzianhütte', 'Sonnenalm', 'Steinadlerhütte', 'Latschenhütte', 'Wurzelalm'];
const KIOSK_NAMES = ['Schirmbar', 'Gamsbar', 'Schneebar', 'Pistenstopp', 'Sonnenbar', 'Hasenbar', 'Glühweinstand', 'Eisbar'];
const RESTAURANT_NAMES = ['Gipfelrestaurant', 'Panoramastube', 'Sonnenterrasse', 'Gipfelstube', 'Bergrestaurant Kristall', 'Adlerblick'];
const LODGE_NAMES = ['Gasthof Post', 'Haus Edelweiss', 'Hotel Alpenhof', 'Pension Sonnblick', 'Berghotel Kaiser', 'Gasthof Hirschen', 'Haus Morgenrot', 'Hotel Bergkristall'];
const TRACK_NAMES = ['Talloipe', 'Sonnenloipe', 'Waldloipe', 'Wiesenloipe', 'Bachloipe', 'Auenloipe', 'Dorfloipe', 'Seeloipe', 'Lärchenloipe', 'Panoramaloipe', 'Mühlenloipe', 'Mondscheinloipe'];
const TRAIL_NAMES = ['Almweg', 'Panoramaweg', 'Höhenweg', 'Waldsteig', 'Sonnenweg', 'Gamssteig', 'Jägersteig', 'Wiesenweg', 'Lärchenweg', 'Aussichtsweg', 'Bachsteig', 'Seeweg', 'Gratweg', 'Murmeltiersteig', 'Kapellenweg', 'Zirbenweg', 'Quellenweg', 'Hirtensteig'];
const OTHER_NAMES: Partial<Record<BuildingKind, string[]>> = {
  chalets: ['Chalets Arnika', 'Chalets Zirbe', 'Chalets Almrausch', 'Chalets Lärche', 'Chalets Silberdistel', 'Chalets Enzian'],
  grand: ['Grand Hotel Kaiserhof', 'Grand Hotel Bellevue', 'Grand Hotel Alpina', 'Grand Hotel Excelsior'],
  apres: ['Murmelstall', 'Tobelkessel', 'Zum Fidelen Murmel', 'Schneekanone', 'Talstadl', 'Die Zirbentenne'],
  rink: ['Eisplatz', 'Eisarena', 'Natureis am Dorf', 'Eislaufplatz'],
  spa: ['Bergtherme', 'Firntherme', 'Murmelbad', 'Therme Firnquell'],
  view: ['Adlerhorst', 'Himmelssteg', 'Gipfelblick', 'Dreitälerblick', 'Wolkenbank'],
  lido: ['Strandbad', 'Seebad am Steg', 'Badeplatz Seewiese', 'Bootsverleih am See'],
  ropes: ['Waldseilgarten', 'Kletterwald Zirbe', 'Hochseilgarten Lärch', 'Kletterwald Almrausch'],
  coaster: ['Alpenflitzer', 'Murmelbahn', 'Almblitz', 'Gamsrutsch'],
  zip: ['Talflieger', 'Adlerflug', 'Seilrutsche Föhn', 'Gipfelflieger'],
  ferrata: ['Klettersteig Adlerwand', 'Klettersteig Gamsband', 'Felsensteig', 'Steig am Roten Turm'],
  launch: ['Startplatz Thermik', 'Flugschule Föhn', 'Startplatz am Grat', 'Tandem Alpenflug'],
  patrol: ['Rettungsstation Steinbock', 'Rettungsstation Gams', 'Rettungsstation Falke', 'Rettungsstation Murmel', 'Rettungsstation Alpenrose', 'Rettungsstation Dohle'],
  parking: ['Parkplatz Talstation', 'Parkplatz Au', 'Parkplatz Wiesen', 'Parkplatz Brücke'],
  garage: ['Pistengarage Lärchboden', 'Pistengarage Almweg', 'Pistengarage Zirbenwald', 'Pistengarage Steinfeld', 'Pistengarage Hochmoos'],
  workshop: ['Seilbahnwerkstatt', 'Bauhof', 'Werkstatt am Bahnhof'],
  tickets: ['Kassenhalle', 'Talstation Service', 'Skidepot am Lift', 'Kassenhalle Süd'],
  kinder: ['Kinderland', 'Zwergenwiese', 'Schneehasenland', 'Bärenpark', 'Murmeliland'],
  meeting: ['Sammelplatz Skischule', 'Treffpunkt Skischule', 'Sammelplatz Bergstation'],
  reservoir: ['Speicherteich', 'Speichersee Almboden', 'Bergsee Hochfeld', 'Speicherteich Sattel'],
  depot: ['Schneedepot', 'Schneedepot Nordhang', 'Schneelager', 'Schneedepot Kar'],
  staff: ['Personalhaus', 'Haus der Mitarbeiter', 'Personalhaus am Bach'],
  supply: ['Warenlager', 'Logistikhalle', 'Umschlagplatz Talstation'],
  bridge: ['Hängebrücke', 'Himmelsbrücke', 'Schluchtensteg', 'Adlerbrücke', 'Tobelbrücke'],
  chapel: ['Gipfelkapelle', 'Bergkapelle St. Bernhard', 'Kapelle am Joch', 'Marienkapelle', 'Kapelle Maria Schnee'],
  igloo: ['Igluweiler', 'Firnweiler', 'Igluweiler Gletscherblick', 'Eisdorf'],
  blast: ['Lawinenwarte', 'Sprengdienst Firnkar', 'Lawinenkommission', 'Sprengstation Sattel', 'Lawinenwarte Nord'],
};

export interface GradePlan {
  a: { x: number; z: number };
  b: { x: number; z: number };
  halfWidth: number;
  cells: number[];
  target: number[];
  cut: number;
  fill: number;
  length: number;
  grade: number;
  cost: number;
  issues: string[];
}

export type BrushKind = 'raise' | 'lower' | 'smooth' | 'level';

export type ResortEvent =
  | { kind: 'heights'; rect: Rect }
  | { kind: 'layers'; rect: Rect }
  /** the snow on the runs inside this block looks different: worn by skis, or thinner or thicker */
  | { kind: 'cover'; rect: Rect }
  | { kind: 'runs' }
  /** what a run is today has changed (skied, a path, neither), or whom a lift carries */
  | { kind: 'uses' }
  /** a lift was built, changed or removed; with `pace`, all that has changed is how fast one is run (its ride time, and how many carriers are on the rope) */
  | { kind: 'lifts'; pace?: boolean }
  /** a lift stopped or started */
  | { kind: 'status' }
  /** a hut or a lodge was built, removed, opened or closed */
  | { kind: 'buildings' }
  /** something was built, removed or undone: time to save */
  | { kind: 'history' };

interface Action {
  label: string;
  hIdx: number[];
  hOld: number[];
  /** cells this action cleared of trees */
  cIdx: number[];
  addedRun?: Run;
  removedRun?: Run;
  addedTrail?: Run;
  removedTrail?: Run;
  addedLift?: Lift;
  removedLift?: Lift;
  addedBuilding?: Building;
  removedBuilding?: Building;
  /** a standing run whose ground this action worked on, and how its ground was described before */
  reworked?: { run: Run; smooth: boolean; bench: boolean };
  /** what the action cost (negative: what it brought in), so undoing it can give the money back */
  money?: number;
  /** the day it was paid, so an old build is not refunded in full */
  stamp?: number;
}

export interface SaveData {
  v: 1;
  seed: number;
  /** `id` on runs, lifts and buildings: the number each had, kept across saving (absent in old saves) */
  /** summer trails: their points in the order they were laid, and what they are for */
  trails?: { id?: number; name: string; points: number[]; use?: SummerUse; fit?: boolean; rule?: RunRule; back?: [RunRule, number]; is?: RunUse; closed?: boolean; track?: boolean }[];
  runs: { id?: number; name: string; points: number[]; width: number; rule?: RunRule; back?: [RunRule, number]; is?: RunUse; summer?: SummerUse; fit?: boolean; smooth: boolean; bench?: boolean; groom?: boolean; groomAt?: number; closed?: boolean; cannons?: boolean; snowOn?: boolean; made?: number; kept?: number[]; gunFrom?: number; gunTo?: number; lights?: boolean; lightsOn?: boolean; feature?: RunFeatureId; bare?: number[] }[];
  /** `pts` is x,z of each station in order; old saves have the two ends as `a` and `b` */
  lifts: { id?: number; type: LiftTypeId; name: string; pts?: number[]; a?: [number, number]; b?: [number, number]; addons?: AddonId[]; mode?: LiftMode; summer?: boolean; carriers?: number; pace?: LiftPace | 'auto'; paceNow?: LiftPace; shut?: number[]; days?: 'busy'; back?: LiftMode }[];
  buildings?: { id?: number; kind: BuildingKind; name: string; x: number; z: number; rot: number; open: boolean; price: number; owner?: 'village'; family?: string; site?: number; cost?: number; extras?: ExtraId[]; service?: Service; melted?: boolean; heap?: boolean; frosts?: number; drive?: number[] }[];
  /** cell index, height change in centimetres, ... */
  heights: number[];
  /** start, length, ... of cleared cells */
  cleared: number[];
  /** how visitors get here (absent in saves from before there was a choice) */
  transport?: Partial<Transport>;
  /** the owner's standing rules, where they are not as a game begins */
  rules?: Partial<Rules>;
  /** the named sets of switches the owner has kept */
  plans?: Plan[];
}

const RUN_NAMES = ['Sonnenhang', 'Hirschsprung', 'Gamsleiten', 'Almweg', 'Kanonenrohr', 'Adlerhorst', 'Steinbock', 'Edelweiss', 'Zirbenwald', 'Morgenrot', 'Abendrot', 'Kaiserblick', 'Schneehase', 'Murmeltier', 'Wolkenstein', 'Silberhang', 'Jägersteig', 'Enzian', 'Nordwand', 'Talabfahrt'];
const CARPET_NAMES = ['Zauberteppich', 'Zwergenband', 'Murmelband', 'Bärenband', 'Märchenband', 'Hasenband'];
const LIFT_NAMES = ['Gipfelbahn', 'Almbahn', 'Sonnenbahn', 'Adlerbahn', 'Seeblick', 'Hochalm', 'Kammbahn', 'Waldbahn', 'Panoramabahn', 'Gratbahn'];

const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** How far a cable hangs below the straight line between two supports, at mid-span. */
export function cableSag(span: number): number {
  // up to the longest span of an ordinary lift the rope is kept taut; the long reaches of a 3S hang deeper
  return span <= 300 ? Math.min(3.2, (span * span) / 5200) : 3.2 + (span - 300) * 0.022;
}

/** Level ground a station needs: its centre sits `back` metres behind the end of the line. */
export function stationPad(type: LiftTypeId, where: 'base' | 'mid' | 'top'): { back: number; rIn: number; rOut: number } {
  const look = LIFT_TYPES[type].look;
  if (look === 'tricable') return where === 'mid' ? { back: 0, rIn: 26, rOut: 44 } : { back: 16, rIn: 31, rOut: 50 };
  const hall = look === 'timber' || look === 'glass';
  if (where === 'mid') return hall ? { back: 0, rIn: 20, rOut: 36 } : { back: 0, rIn: 15, rOut: 30 };
  if (hall) return { back: 13, rIn: 25, rOut: 42 };
  if (look === 'carpet') return { back: 1, rIn: 4, rOut: 10 };
  if (type === 'drag') return where === 'base' ? { back: 4, rIn: 11, rOut: 22 } : { back: 3, rIn: 9, rOut: 20 };
  // express chairs let go of the cable inside a long station at both ends
  if (type !== 'chair') return where === 'base' ? { back: 9, rIn: 20, rOut: 36 } : { back: 8, rIn: 18, rOut: 33 };
  return where === 'base' ? { back: 9, rIn: 19, rOut: 34 } : { back: 5, rIn: 14, rOut: 28 };
}

export class Resort {
  readonly world: World;
  runs: Run[] = [];
  /** summer trails: narrow paths for walkers and bikes. Kept apart from the runs, so that nothing to do with snow ever sees them */
  trails: Run[] = [];
  lifts: Lift[] = [];
  /** per cell: 1 where the ground may not be changed (village, lake, buildings, the map's rim) */
  readonly locked: Uint8Array;
  /** how the wind lies on this mountain */
  readonly wind: WindField;
  /** how the snow lies: by height, by the way a slope faces, by what the wind does with it */
  readonly snow: SnowField;
  /** the views the mountain has, from its shape */
  readonly scenery: SceneryField;
  /** where avalanches start on this mountain and where they run, and how loaded each path is */
  readonly avalanches: Avalanches;
  /** gusts on open mid-mountain ground now, km/h */
  generalWind = 0;
  /** cells under a lift station, refreshed before each piece of earthwork */
  private readonly pads: Uint8Array;

  private readonly n: number;
  private readonly cell: number;
  private readonly half: number;
  private readonly forest: Float32Array | null;
  buildings: Building[] = [];
  /** how visitors get here and between the ways in */
  transport: Transport = { buses: 1, fee: 0, fullFree: false, valleyBus: false, rail: false, coaches: false, parkRide: false };
  /** the owner's standing rules for what opens and shuts by itself */
  rules: Rules = { ...RULES_USUAL };
  /** named sets of every switch, kept by the owner */
  plans: Plan[] = [];
  /** set from outside: a run that something else holds shut today (a race): a plan neither keeps that shut nor lifts it */
  planHold: (r: Run) => boolean = () => false;
  /** is today a weekend day or in a holiday week (set by the calendar's keeper each morning): lifts that run on busy days only go by it */
  busyDay = true;
  /** Land the village council keeps closed: the name of what a circle touches, or null. Set by the council while it sits. */
  reserved: ((x: number, z: number, r: number) => string | null) | null = null;
  /** forest felled for the owner's own runs and lifts since the council last counted, in square metres; and houses bought from villagers */
  felledSince = 0;
  boughtSince = 0;
  /** what the last undo gave back or took, in money */
  undoneMoney = 0;
  /** runs drawn white by their machine snow */
  private whiteRuns = new Map<number, number>();
  /** the day the last undone action was paid for */
  undoneStamp = 0;
  /** the last undone action had put up a lift or a building: things with a second-hand value */
  undoneSolid = false;
  private listeners = new Set<(e: ResortEvent) => void>();
  private history: Action[] = [];
  private nextId = 1;

  // scratch for footprints
  private fpDist: Float32Array;
  private fpLat: Float32Array;
  /** nearest sample of the line, per cell of the last footprint */
  private fpIdx: Int32Array;
  private fpStamp: Uint32Array;
  private fpGen = 0;
  /** per cell: least distance outside a run's edge, to pick which run a cell belongs to */
  private edge: Float32Array;

  private stroke: { label: string; old: Map<number, number>; rect: Rect | null; cleared: number[] } | null = null;

  constructor(world: World, forestDensity: Float32Array | null = null) {
    this.world = world;
    this.n = world.grid;
    this.cell = world.cell;
    this.half = world.size / 2;
    this.forest = forestDensity;
    const nn = this.n * this.n;
    this.fpDist = new Float32Array(nn);
    this.fpLat = new Float32Array(nn);
    this.fpIdx = new Int32Array(nn);
    this.fpStamp = new Uint32Array(nn);
    this.edge = new Float32Array(nn).fill(1e9);
    this.locked = new Uint8Array(nn);
    this.pads = new Uint8Array(nn);
    this.wind = new WindField(world, forestDensity);
    this.snow = new SnowField(world, this.wind, forestDensity);
    this.scenery = new SceneryField(world, forestDensity);
    // (found on the mountain as it was made, before anything is built: the paths keep their numbers in a saved game)
    this.avalanches = new Avalanches(world, this.snow, forestDensity, world.seed);
    this.refreshLocks();
    this.clearRoad();
    this.stampPaved();
  }

  /** The slope of the ground at a point, over the same baseline the runs are measured on. */
  groundSlope(x: number, z: number): { grade: number; dx: number; dz: number } {
    const w = this.world;
    const e = SLOPE_BASE / 2;
    const gx = (w.heightAt(x + e, z) - w.heightAt(x - e, z)) / (2 * e);
    const gz = (w.heightAt(x, z + e) - w.heightAt(x, z - e)) / (2 * e);
    const grade = Math.hypot(gx, gz);
    // dx, dz point downhill
    return { grade, dx: grade > 1e-6 ? -gx / grade : 0, dz: grade > 1e-6 ? -gz / grade : 0 };
  }

  on(fn: (e: ResortEvent) => void): void {
    this.listeners.add(fn);
  }

  private emit(e: ResortEvent): void {
    // the rails and wires follow the ground
    if (e.kind === 'heights') this.rideCache.clear();
    // where the resort begins follows its car park
    if (e.kind === 'buildings') {
      this.syncArrival();
      this.stampPaved();
    }
    // the grass keeps off a path: stamped again when the paths change
    if (e.kind === 'runs' && this.pathsKey() !== this.pavedFor) this.stampPaved();
    // a hut's neighbours and supply route follow the runs and lifts around it
    // (a lift run at another pace stands where it stood: nothing around it has changed)
    const paceOnly = e.kind === 'lifts' && !!e.pace;
    if ((e.kind === 'runs' || e.kind === 'lifts') && !paceOnly && this.buildings.length) this.relinkBuildings();
    // what lies under each avalanche path has to be looked at again
    if ((e.kind === 'runs' || e.kind === 'lifts' || e.kind === 'buildings') && !paceOnly) this.avalanches.stale = true;
    for (const fn of this.listeners) fn(e);
  }

  /** A number for something new; a saved thing keeps the one it had, so whatever refers to it still does. */
  private takeId(saved?: number): number {
    if (saved !== undefined && saved > 0) {
      this.nextId = Math.max(this.nextId, saved + 1);
      return saved;
    }
    return this.nextId++;
  }

  /** how many things could be undone, one after another */
  get undoDepth(): number {
    return this.history.length;
  }

  get canUndo(): boolean {
    return this.history.length > 0;
  }

  get undoLabel(): string {
    return this.history.length ? this.history[this.history.length - 1].label : '';
  }

  /** Work out which cells may never be landscaped. Call again once the buildings are placed. */
  refreshLocks(): void {
    const { n, cell, half, world } = this;
    const L = this.locked;
    L.fill(0);
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const k = j * n + i;
        if (i < 4 || j < 4 || i > n - 5 || j > n - 5) L[k] = 1;
        // (2: the levelled ground of a village, where only the villagers themselves may build)
        else if (world.padCover[k] > 0.2) L[k] = 2;
        else if (world.baseHeights[k] < world.lake.level + 1.4 && Math.hypot(i * cell - half - world.lake.x, j * cell - half - world.lake.z) < 900) L[k] = 1;
      }
    }
    for (const o of world.obstacles) {
      const r = o.r + 8;
      this.forCircle(o.x, o.z, r, (k) => {
        L[k] = 1;
      });
    }
  }

  /** Mark the levelled pads of today's lift stations: earthworks leave them alone. */
  private guardPads(): void {
    const P = this.pads;
    P.fill(0);
    for (const l of this.lifts) {
      for (const pad of this.padsOf(l)) {
        this.forCircle(pad.x, pad.z, pad.rIn + 4, (k) => {
          P[k] = 1;
        });
      }
    }
    for (const b of this.buildings) {
      this.forCircle(b.x, b.z, BUILDING_TYPES[b.kind].radius + 4, (k) => {
        P[k] = 1;
      });
    }
  }

  private forCircle(x: number, z: number, r: number, fn: (k: number, d: number) => void): Rect {
    const { n, cell, half } = this;
    const i0 = Math.max(0, Math.floor((x - r + half) / cell));
    const i1 = Math.min(n - 1, Math.ceil((x + r + half) / cell));
    const j0 = Math.max(0, Math.floor((z - r + half) / cell));
    const j1 = Math.min(n - 1, Math.ceil((z + r + half) / cell));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const d = Math.hypot(i * cell - half - x, j * cell - half - z);
        if (d <= r) fn(j * n + i, d);
      }
    }
    return { i0, j0, i1, j1 };
  }

  /**
   * An avalanche has gone through standing forest: the trees along a line (x, y, z points, the
   * first `count` of them) are gone, `halfWidth` either side. It is not something to undo.
   */
  flatten(line: Float32Array, from: number, to: number, halfWidth: number): void {
    const w = this.world;
    let rect: Rect | null = null;
    let any = false;
    for (let i = from; i <= to; i++) {
      rect = Resort.grow(rect, this.forCircle(line[i * 3], line[i * 3 + 2], halfWidth, (k) => {
        if (w.cleared[k] || !this.forest || this.forest[k] <= 0) return;
        w.cleared[k] = 1;
        any = true;
      }));
    }
    if (rect && any) this.emit({ kind: 'layers', rect });
  }

  private rectAround(x0: number, z0: number, x1: number, z1: number, pad: number): Rect {
    const { n, cell, half } = this;
    return {
      i0: clamp(Math.floor((Math.min(x0, x1) - pad + half) / cell), 0, n - 1),
      j0: clamp(Math.floor((Math.min(z0, z1) - pad + half) / cell), 0, n - 1),
      i1: clamp(Math.ceil((Math.max(x0, x1) + pad + half) / cell), 0, n - 1),
      j1: clamp(Math.ceil((Math.max(z0, z1) + pad + half) / cell), 0, n - 1),
    };
  }

  private static grow(a: Rect | null, b: Rect): Rect {
    if (!a) return { ...b };
    return { i0: Math.min(a.i0, b.i0), j0: Math.min(a.j0, b.j0), i1: Math.max(a.i1, b.i1), j1: Math.max(a.j1, b.j1) };
  }

  private static hits(a: Rect, b: Rect): boolean {
    return a.i0 <= b.i1 && a.i1 >= b.i0 && a.j0 <= b.j1 && a.j1 >= b.j0;
  }

  /** The closed land a line crosses, if any. */
  private heldAlong(line: Float32Array, count: number, r: number): string | null {
    if (!this.reserved) return null;
    for (let i = 0; i < count; i += 2) {
      const name = this.reserved(line[i * 3], line[i * 3 + 2], r);
      if (name) return name;
    }
    return null;
  }

  private inBounds(x: number, z: number, margin: number): boolean {
    return Math.abs(x) < this.half - margin && Math.abs(z) < this.half - margin;
  }

  /** How thickly the forest stood here when the map was made, 0..1 (0 where the trees have been cleared). */
  forestAt(x: number, z: number): number {
    if (!this.forest) return 0;
    const k = Math.round((z + this.half) / this.cell) * this.n + Math.round((x + this.half) / this.cell);
    return this.world.cleared[k] ? 0 : (this.forest[k] ?? 0);
  }

  /** The resort buys a villager's business: from now on it is the resort's own, at what was paid for it. */
  buyOut(id: number, price: number): void {
    const b = this.buildings.find((x) => x.id === id);
    if (!b || b.owner !== 'village') return;
    delete b.owner;
    delete b.site;
    this.boughtSince++;
    b.cost = price;
    b.open = true;
    this.emit({ kind: 'buildings' });
    this.emit({ kind: 'history' });
  }

  private blockedBy(x: number, z: number, r: number): boolean {
    for (const o of this.world.obstacles) if (Math.hypot(o.x - x, o.z - z) < o.r + r) return true;
    return false;
  }

  /** The rail of a coaster and the wire of a zip line, as they follow from where the thing stands and the ground as it is now. */
  private rideCache = new Map<string, CoasterTrack | ZipLine | BridgeSpan>();
  coasterOf(b: { x: number; y: number; z: number; rot: number }): CoasterTrack {
    const key = `c:${b.x}:${b.y}:${b.z}:${b.rot}`;
    let t = this.rideCache.get(key) as CoasterTrack | undefined;
    if (!t) {
      if (this.rideCache.size > 48) this.rideCache.clear();
      t = coasterTrack(this.world, b);
      this.rideCache.set(key, t);
    }
    return t;
  }

  zipOf(b: { x: number; y: number; z: number; rot: number }): ZipLine {
    const key = `z:${b.x}:${b.y}:${b.z}:${b.rot}`;
    let l = this.rideCache.get(key) as ZipLine | undefined;
    if (!l) {
      if (this.rideCache.size > 48) this.rideCache.clear();
      l = zipLine(this.world, b);
      this.rideCache.set(key, l);
    }
    return l;
  }

  /** What a coaster's rail would run into, in words, or '' where its way is clear. `own`: the radius of its own station, which it leaves and comes back to. */
  private railHits(t: CoasterTrack, x: number, z: number, own: number, moving: number): string {
    const w = this.world;
    const pads: { x: number; z: number; r: number; name: string }[] = [];
    for (const l of this.lifts) for (const pad of this.padsOf(l)) pads.push({ x: pad.x, z: pad.z, r: pad.rIn * 0.85 + 2.5, name: l.name });
    for (let i = 0; i < t.count; i += 2) {
      const px = t.line[i * 3];
      const pz = t.line[i * 3 + 2];
      if (Math.hypot(px - x, pz - z) < own + 2) continue;
      if (!this.inBounds(px, pz, 40)) return 'The rail would leave the land you can build on';
      if (this.inLake(px, pz, w.heightAt(px, pz))) return 'The rail would run into the lake';
      const r = this.runAt(px, pz);
      if (r) return `The rail would cross ${r.name}`;
      if (this.roadDistance(px, pz) < 7) return 'The rail would cross the valley road';
      if (this.blockedBy(px, pz, 3)) return 'The rail would run into a house';
      for (const o of this.buildings) if (o.id !== moving && Math.hypot(o.x - px, o.z - pz) < BUILDING_TYPES[o.kind].radius * 0.85 + 2.5) return `The rail would run into ${o.name}`;
      for (const pad of pads) if (Math.hypot(pad.x - px, pad.z - pz) < pad.r) return `The rail would run into the station of ${pad.name}`;
      if (i + 2 < t.count) {
        const rise = Math.abs(t.line[i * 3 + 7] - t.line[i * 3 + 1]);
        const run = Math.hypot(t.line[i * 3 + 6] - px, t.line[i * 3 + 8] - pz);
        if (rise > run * 0.95 + 1) return 'The hill is too broken for the rail here';
      }
    }
    // and the other rides
    for (const o of this.buildings) {
      if (o.id === moving) continue;
      if (o.kind === 'coaster') {
        const u = this.coasterOf(o);
        for (let i = 0; i < t.count; i += 2) for (let j = 0; j < u.count; j += 2) if (Math.hypot(t.line[i * 3] - u.line[j * 3], t.line[i * 3 + 2] - u.line[j * 3 + 2]) < 3) return `The rail would cross the rail of ${o.name}`;
      } else if (o.kind === 'zip') {
        const l = this.zipOf(o);
        for (let i = 0; i < t.count; i += 2) if (Math.hypot(t.line[i * 3] - l.ex, t.line[i * 3 + 2] - l.ez) < 9) return `The rail would run through the landing of ${o.name}`;
        // (someone hanging under the wire and someone sitting on a sled need room between them)
        if (this.wireOverRail(l, t) < WIRE_OVER_RAIL) return `The rail would pass too close under the wire of ${o.name}`;
      }
    }
    return '';
  }

  /** How far a zip line's wire hangs over a coaster's rail where the two cross, in metres; Infinity where they do not. */
  private wireOverRail(l: ZipLine, t: CoasterTrack): number {
    const dx = l.ex - l.ax;
    const dz = l.ez - l.az;
    const len2 = dx * dx + dz * dz || 1;
    let low = Infinity;
    for (let i = 0; i < t.count; i++) {
      const px = t.line[i * 3];
      const pz = t.line[i * 3 + 2];
      const u = ((px - l.ax) * dx + (pz - l.az) * dz) / len2;
      if (u <= 0 || u >= 1 || Math.hypot(l.ax + dx * u - px, l.az + dz * u - pz) > 3) continue;
      low = Math.min(low, zipAt(l, u)[1] - t.line[i * 3 + 1]);
    }
    return low;
  }

  /** The rail of a coaster or the landing of a zip line within `r` metres of a place, in words; '' if there is none. */
  private rideUnder(x: number, z: number, r: number): string {
    for (const o of this.buildings) {
      if (o.kind === 'coaster') {
        const t = this.coasterOf(o);
        if (Math.hypot(o.x - x, o.z - z) > t.reach + 80 + r) continue;
        for (let i = 0; i < t.count; i += 2) if (Math.hypot(t.line[i * 3] - x, t.line[i * 3 + 2] - z) < r + 2) return `the rail of ${o.name}`;
      } else if (o.kind === 'zip') {
        const l = this.zipOf(o);
        if (Math.hypot(l.ex - x, l.ez - z) < r + 7) return `the landing of ${o.name}`;
      }
    }
    return '';
  }

  /** The coaster whose rail a strip `reach` either side of this line would cut, by name; '' if none. */
  private railAcross(line: Float32Array, count: number, reach: number): string {
    for (const o of this.buildings) {
      if (o.kind !== 'coaster') continue;
      const t = this.coasterOf(o);
      // (most runs are nowhere near it)
      let near = false;
      for (let i = 0; i < count && !near; i += 4) if (Math.hypot(line[i * 3] - o.x, line[i * 3 + 2] - o.z) < t.reach + 80 + reach) near = true;
      if (!near) continue;
      for (let j = 0; j < t.count; j += 2) {
        const px = t.line[j * 3];
        const pz = t.line[j * 3 + 2];
        for (let i = 0; i < count; i++) if (Math.hypot(line[i * 3] - px, line[i * 3 + 2] - pz) < reach) return o.name;
      }
    }
    return '';
  }

  /** A cell of the lake's low shore: closed to earthworks and building, so that the lake stays as it is. */
  private shoreCell(k: number): boolean {
    const { n, cell, half, world } = this;
    const i = k % n;
    const j = (k - i) / n;
    if (i < 4 || j < 4 || i > n - 5 || j > n - 5) return false;
    return world.baseHeights[k] < world.lake.level + 1.4 && Math.hypot(i * cell - half - world.lake.x, j * cell - half - world.lake.z) < 900;
  }

  /** Where a beach pointed at this place on the shore would stand: drawn up so that the water's edge lies just in front of it. */
  private shoreSpot(x: number, z: number): { x: number; z: number } | null {
    const k = this.world.lake;
    for (let pass = 0; pass < 2; pass++) {
      const dir = this.waterDir(x, z, 46);
      if (dir === null) return pass ? { x, z } : null;
      const ux = Math.sin(dir);
      const uz = Math.cos(dir);
      const wet = (d: number): boolean => {
        const px = x + ux * d;
        const pz = z + uz * d;
        return this.world.heightAt(px, pz) < k.level - 0.05 && Math.hypot((px - k.x) / (k.rx * 1.3), (pz - k.z) / (k.rz * 1.3)) < 1;
      };
      // the edge nearest to where it was pointed, going from land into water on the way to the open lake
      let edge: number | null = null;
      let was = wet(-30);
      for (let d = -29.75; d <= 50; d += 0.25) {
        const now = wet(d);
        if (now && !was && (edge === null || Math.abs(d) < Math.abs(edge))) edge = d;
        was = now;
      }
      if (edge === null) return pass ? { x, z } : null;
      const shift = edge - LIDO_EDGE;
      if (Math.abs(shift) < 0.5) break;
      x += ux * shift;
      z += uz * shift;
    }
    return { x, z };
  }

  /** In the lake itself: below its level and inside its own shore (the valley floor further along may lie lower, and is dry). */
  /** The way to the lake's open water from a place on its shore, as a heading; null where there is none within `reach` metres. */
  private waterDir(x: number, z: number, reach: number): number | null {
    const k = this.world.lake;
    let sx = 0;
    let sz = 0;
    let n = 0;
    for (let a = 0; a < 16; a++) {
      const ax = Math.sin((a / 16) * Math.PI * 2);
      const az = Math.cos((a / 16) * Math.PI * 2);
      for (const d of [reach * 0.55, reach]) {
        const px = x + ax * d;
        const pz = z + az * d;
        if (this.world.heightAt(px, pz) < k.level - 0.25 && Math.hypot((px - k.x) / (k.rx * 1.3), (pz - k.z) / (k.rz * 1.3)) < 1) {
          sx += ax;
          sz += az;
          n++;
          break;
        }
      }
    }
    return n >= 2 && Math.hypot(sx, sz) > 0.5 ? Math.atan2(sx, sz) : null;
  }

  private inLake(x: number, z: number, y: number): boolean {
    const k = this.world.lake;
    return y < k.level + 0.6 && Math.hypot((x - k.x) / (k.rx * 1.3), (z - k.z) / (k.rz * 1.3)) < 1;
  }

  // ───────────────────────────── runs ─────────────────────────────

  /**
   * Lay a run through the given control points on the ground as it is, and measure it.
   * Nothing is changed. @param keepOrder do not flip the points so they run downhill
   */
  planRun(pointsIn: number[], width: number, keepOrder = false): RunPlan {
    const w = this.world;
    // drop control points that sit on top of each other
    let pts: number[] = [];
    for (let p = 0; p < pointsIn.length; p += 2) {
      if (pts.length && Math.hypot(pts[pts.length - 2] - pointsIn[p], pts[pts.length - 1] - pointsIn[p + 1]) < 4) continue;
      // to the decimetre, as a save file keeps them: a reloaded run is then exactly the same run
      pts.push(Math.round(pointsIn[p] * 10) / 10, Math.round(pointsIn[p + 1] * 10) / 10);
    }
    const issues: string[] = [];
    const notes: string[] = [];
    if (pts.length >= 4 && !keepOrder && w.heightAt(pts[0], pts[1]) < w.heightAt(pts[pts.length - 2], pts[pts.length - 1])) {
      const rev: number[] = [];
      for (let p = pts.length - 2; p >= 0; p -= 2) rev.push(pts[p], pts[p + 1]);
      pts = rev;
    }
    const flat = pts.length >= 4 ? resample(splineThrough(pts, 2), RUN_STEP) : pts.slice();
    const count = flat.length / 2;
    const line = new Float32Array(count * 3);
    const steep = new Float32Array(count);
    const along = new Float32Array(count);
    const side = new Float32Array(count);
    const fall = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      line[i * 3] = flat[i * 2];
      line[i * 3 + 1] = w.heightAt(flat[i * 2], flat[i * 2 + 1]);
      line[i * 3 + 2] = flat[i * 2 + 1];
    }
    const plan: RunPlan = { points: pts, width, line, count, steep, along, side, fall, length: 0, drop: 0, avgGrade: 0, maxGrade: 0, cls: 0, difficulty: 'green', flatLength: 0, uphillLength: 0, tiltLength: 0, forestArea: 0, cost: 0, issues, notes };
    if (count < 2) {
      issues.push('Place at least two points');
      return plan;
    }

    // Slope is measured over a 40 m baseline: the snowpack and the groomer bridge anything
    // smaller, so a gully a few metres wide does not make a run steep.
    const e = SLOPE_BASE / 2;
    const reach = width * 0.3;
    let outside = false;
    let wet = false;
    let blocked = false;
    for (let i = 0; i < count; i++) {
      const x = flat[i * 2];
      const z = flat[i * 2 + 1];
      const a = Math.max(0, i - 2);
      const b = Math.min(count - 1, i + 2);
      let tx = flat[b * 2] - flat[a * 2];
      let tz = flat[b * 2 + 1] - flat[a * 2 + 1];
      const tl = Math.hypot(tx, tz) || 1;
      tx /= tl;
      tz /= tl;
      // the ground's gradient, averaged at three places across the run
      let gx = 0;
      let gz = 0;
      for (const o of [-reach, 0, reach]) {
        const sx = x - tz * o;
        const sz = z + tx * o;
        gx += (w.heightAt(sx + e, sz) - w.heightAt(sx - e, sz)) / (2 * e);
        gz += (w.heightAt(sx, sz + e) - w.heightAt(sx, sz - e)) / (2 * e);
      }
      gx /= 3;
      gz /= 3;
      // down the run, over the same baseline, from the line's own profile
      const a3 = Math.max(0, i - 3);
      const b3 = Math.min(count - 1, i + 3);
      along[i] = (line[a3 * 3 + 1] - line[b3 * 3 + 1]) / Math.max(1, (b3 - a3) * RUN_STEP);
      side[i] = Math.abs(gx * -tz + gz * tx);
      fall[i] = Math.hypot(gx, gz);
      // Pistes are graded by their pitch down the run and their tilt across it, whichever is
      // greater. So a line straight down a hillside takes its full pitch, a diagonal takes
      // less, and a traverse stays hard until a bench is cut for it.
      steep[i] = Math.max(0, along[i], side[i]);
      if (!this.inBounds(x, z, 70)) outside = true;
      if (this.inLake(x, z, line[i * 3 + 1])) wet = true;
      if (this.blockedBy(x, z, width * 0.3)) blocked = true;
    }
    // "Except for short sections": the grade is the pitch the run holds for 85 m on end, or
    // its mean over any 150 m if that is more. A step of 30 m does not make a blue run red.
    const sustained = (v: Float32Array, win: number): number => {
      const wn = Math.min(win, count);
      let best = 0;
      let sum = 0;
      for (let i = 0; i < count; i++) {
        sum += v[i];
        if (i >= wn) sum -= v[i - wn];
        if (i >= wn - 1) best = Math.max(best, sum / wn);
      }
      return best;
    };
    const maxGrade = gradingPitch(steep, 0, count);
    const maxFall = sustained(fall, 9);
    let flatN = 0;
    let upN = 0;
    let tiltN = 0;
    let tiltHard = 0;
    for (let i = 0; i < count; i++) {
      if (along[i] < -0.02) upN++;
      else if (along[i] < 0.03) flatN++;
      if (side[i] > GRADE_LIMITS[1]) tiltN++;
      if (side[i] > GRADE_LIMITS[2]) tiltHard++;
    }
    plan.length = (count - 1) * RUN_STEP;
    plan.drop = line[1] - line[(count - 1) * 3 + 1];
    plan.avgGrade = plan.drop / Math.max(1, plan.length);
    plan.maxGrade = maxGrade;
    plan.cls = gradeClass(maxGrade);
    plan.difficulty = DIFFICULTIES[plan.cls];
    plan.flatLength = flatN * RUN_STEP;
    plan.uphillLength = upN * RUN_STEP;
    plan.tiltLength = tiltN * RUN_STEP;

    if (this.forest) {
      const cells = this.footprint(line, count, width / 2 + 3);
      let area = 0;
      for (const k of cells) if (!w.cleared[k]) area += this.forest[k];
      plan.forestArea = area * this.cell * this.cell;
    }
    plan.cost = Math.round((plan.length * 6 + plan.forestArea * 0.55) / 100) * 100;

    const held = this.heldAlong(line, count, width / 2);
    if (held) issues.push(closedWords(held));
    if (plan.length < 80) issues.push('Too short: a run needs at least 80 m');
    if (outside) issues.push('Leaves the resort area');
    if (wet) issues.push('Crosses the lake');
    if (blocked) issues.push('Runs into a building');
    if (count >= 2) {
      // the sleds of a coaster run all year: a piste may not cross their rail
      const rail = this.railAcross(line, count, width / 2 + 1.5);
      if (rail) issues.push(`Crosses the rail of ${rail}`);
    }
    if (maxFall > 0.95) issues.push('Too steep to hold snow');
    if (plan.uphillLength >= 30) notes.push(`${plan.uphillLength} m runs uphill`);
    if (plan.flatLength >= 60) notes.push(`${plan.flatLength} m is nearly flat: skiers will have to push`);
    // Across a piste, up to 25% is normal on an easy run and up to 40% on a red one.
    if (tiltHard * RUN_STEP >= 40) notes.push(`${tiltHard * RUN_STEP} m tilts sideways by over ${Math.round(GRADE_LIMITS[2] * 100)}%: turn the line downhill or cut a bench`);
    else if (plan.tiltLength >= 60) notes.push(`${plan.tiltLength} m tilts sideways by over ${Math.round(GRADE_LIMITS[1] * 100)}%, more than an easy run should`);
    // a run is only skied if people can get to its top and away from its bottom
    if (!issues.length) {
      const near = (x: number, z: number, end: boolean): boolean => {
        if (end && Math.hypot(x - w.village.x, z - w.village.z) <= w.village.r + 220) return true;
        for (const l of this.lifts) {
          const last = l.stations.length - 1;
          for (let k = 0; k <= last; k++) {
            if ((end ? k === last : k === 0) && LIFT_TYPES[l.type].down <= 0) continue;
            if (Math.hypot(l.stations[k].x - x, l.stations[k].z - z) <= 160) return true;
          }
        }
        for (const r of this.runs) if (r.count >= 2 && r.line !== line && this.nearRect(r.rect, x, z, r.width / 2 + 110) && Resort.nearestOn(r, x, z).d <= r.width / 2 + 110) return true;
        return false;
      };
      const e3 = (count - 1) * 3;
      if (!near(line[0], line[2], false)) notes.push('No lift or run comes near the top: nobody could get to it yet');
      if (!near(line[e3], line[e3 + 2], true)) notes.push('The bottom is not near a lift, a run or the village: nobody could get away from it yet');
    }
    {
      // avalanche paths the line lies in: what the biggest slide down each would cross
      const names: string[] = [];
      for (let i = 0; i < count; i += 4) {
        for (const p of this.avalanches.pathsAt(line[i * 3], line[i * 3 + 2], plan.width / 2)) if (!names.includes(p.name)) names.push(p.name);
      }
      if (names.length) notes.push(`Crosses the avalanche path${names.length > 1 ? 's' : ''} ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}: it will be shut, or buried, when the danger is high (Avalanche map, key 5)`);
    }
    return plan;
  }

  /**
   * Cells within `reach` of a centre line. Afterwards fpDist and fpLat hold, for each returned
   * cell, its distance from the line and its signed offset across it.
   */
  private footprint(line: Float32Array, count: number, reach: number): number[] {
    const { n, cell, half } = this;
    const gen = ++this.fpGen;
    const cells: number[] = [];
    for (let p = 0; p < count; p++) {
      const px = line[p * 3];
      const pz = line[p * 3 + 2];
      const a = Math.max(0, p - 1);
      const b = Math.min(count - 1, p + 1);
      let tx = line[b * 3] - line[a * 3];
      let tz = line[b * 3 + 2] - line[a * 3 + 2];
      const tl = Math.hypot(tx, tz) || 1;
      tx /= tl;
      tz /= tl;
      const i0 = Math.max(0, Math.floor((px - reach + half) / cell));
      const i1 = Math.min(n - 1, Math.ceil((px + reach + half) / cell));
      const j0 = Math.max(0, Math.floor((pz - reach + half) / cell));
      const j1 = Math.min(n - 1, Math.ceil((pz + reach + half) / cell));
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const dx = i * cell - half - px;
          const dz = j * cell - half - pz;
          const d = Math.hypot(dx, dz);
          if (d >= reach) continue;
          const k = j * n + i;
          if (this.fpStamp[k] !== gen) {
            this.fpStamp[k] = gen;
            this.fpDist[k] = d;
            this.fpLat[k] = dx * -tz + dz * tx;
            this.fpIdx[k] = p;
            cells.push(k);
          } else if (d < this.fpDist[k]) {
            this.fpDist[k] = d;
            this.fpLat[k] = dx * -tz + dz * tx;
            this.fpIdx[k] = p;
          }
        }
      }
    }
    return cells;
  }

  private runRect(line: Float32Array, count: number, width: number): Rect {
    let x0 = Infinity;
    let x1 = -Infinity;
    let z0 = Infinity;
    let z1 = -Infinity;
    for (let i = 0; i < count; i++) {
      x0 = Math.min(x0, line[i * 3]);
      x1 = Math.max(x1, line[i * 3]);
      z0 = Math.min(z0, line[i * 3 + 2]);
      z1 = Math.max(z1, line[i * 3 + 2]);
    }
    return this.rectAround(x0, z0, x1, z1, width / 2 + 20);
  }

  /** Rewrite the piste layers inside a block of cells from the runs that cross it. */
  private restamp(rect: Rect): void {
    const { n, world } = this;
    for (let j = rect.j0; j <= rect.j1; j++) {
      for (let i = rect.i0; i <= rect.i1; i++) {
        const k = j * n + i;
        world.pisteCover[k] = 0;
        world.pisteLat[k] = 0;
        world.pisteClass[k] = 0;
        world.pisteSnow[k] = 0;
        this.edge[k] = 1e9;
      }
    }
    for (const run of this.runs) {
      if (!Resort.hits(run.rect, rect)) continue;
      const half = run.width / 2;
      const cells = this.footprint(run.line, run.count, half + 14);
      for (const k of cells) {
        const i = k % n;
        const j = (k / n) | 0;
        if (i < rect.i0 || i > rect.i1 || j < rect.j0 || j > rect.j1) continue;
        const d = this.fpDist[k];
        const inner = Math.max(2, half - 5);
        const cover = 1 - smoothstep(inner, half + 2, d);
        if (d - half < this.edge[k]) {
          this.edge[k] = d - half;
          // an ungroomed run has no corduroy: the shader draws its ridges from this offset
          world.pisteLat[k] = run.groom ? this.fpLat[k] : 0;
          world.pisteClass[k] = run.cls;
        }
        if (cover > world.pisteCover[k]) world.pisteCover[k] = cover;
        if (run.made > 5 && cover > world.pisteSnow[k] && this.gunned(run, this.fpIdx[k])) world.pisteSnow[k] = cover;
        if (run.kept > 5 && cover > world.pisteSnow[k] && this.keptOn(run, this.fpIdx[k])) world.pisteSnow[k] = cover;
      }
    }
    this.emit({ kind: 'layers', rect });
    this.stampCover(rect);
  }

  /** what each run's snow looked like when it was last drawn: how worn, and how thin at each point down it */
  private coverOf = new Map<number, { sig: string; wear: number; soft: number; thin: Uint8Array; deep: Uint8Array }>();

  /**
   * The snow at each point down a run, cm: what lies there naturally and the machine snow where
   * the cannons reach. `depthAt` gives the natural snow at a place. A piste is as good as its
   * barest part across: the least of the middle and the two edges counts, so that one lying
   * half on grass is not taken for one under snow.
   */
  runDepth(r: Run, i: number, depthAt: (x: number, z: number) => number): number {
    const k = i * 3;
    const x = r.line[k];
    const z = r.line[k + 2];
    let d = depthAt(x, z);
    if (r.width > 8 && r.count > 1) {
      const a = Math.max(0, i - 1) * 3;
      const b = Math.min(r.count - 1, i + 1) * 3;
      const dx = r.line[b] - r.line[a];
      const dz = r.line[b + 2] - r.line[a + 2];
      const len = Math.hypot(dx, dz);
      if (len > 0.01) {
        const h = (r.width / 2 - 2) / len;
        d = Math.min(d, depthAt(x - dz * h, z + dx * h), depthAt(x + dz * h, z - dx * h));
      }
    }
    return d + (r.made > 0 && this.gunned(r, i) ? r.made : 0) + (this.keptOn(r, i) ? r.kept : 0);
  }

  /** Where a run's snow is thinnest: how much lies there, and how far down the run that is, m. */
  thinnest(r: Run, depthAt: (x: number, z: number) => number): { cm: number; at: number } {
    let cm = Infinity;
    let at = 0;
    for (let i = 0; i < r.count; i += 2) {
      const d = this.runDepth(r, i, depthAt);
      if (d < cm) {
        cm = d;
        at = i * RUN_STEP;
      }
    }
    return { cm, at };
  }

  /**
   * Bring the picture of the snow on the runs up to date: how far skis have chopped each one and
   * how thin the cover is along it. Cheap to call often: only runs that look different from the
   * last time are drawn again. Pass null when there is no snow to show (summer).
   */
  showSnow(depthAt: ((x: number, z: number) => number) | null): void {
    const alive = new Set<number>();
    for (const r of this.runs) {
      alive.add(r.id);
      const thin = new Uint8Array(r.count);
      // how much lies at each point, in steps of 2 cm; 255 when there is no snow to speak of (summer)
      const deep = new Uint8Array(r.count).fill(255);
      // fresh snow fills the troughs between the bumps until it is skied out
      const wear = depthAt ? Math.round((1 - r.surface) * (1 - Math.min(0.75, r.powder / 16)) * 10) / 10 : 0;
      if (depthAt) {
        let least = Infinity;
        let at = 0;
        let sum = 0;
        // (the stretches with too little to ski: how many, and the longest)
        let ok = 0;
        let gaps = 0;
        let gapFrom = -1;
        let longest = 0;
        let longestAt = 0;
        for (let i = 0; i < r.count; i++) {
          const d = this.runDepth(r, i, depthAt);
          thin[i] = Math.round(thinOf(d) * 10);
          deep[i] = Math.min(254, Math.round(d / 2));
          sum += d;
          if (d < least) {
            least = d;
            at = i;
          }
          if (i === 0) r.snowTop = d;
          if (d >= SNOW_MIN) {
            ok++;
            gapFrom = -1;
          } else {
            if (gapFrom < 0) {
              gapFrom = i;
              gaps++;
            }
            if (i - gapFrom + 1 > longest) {
              longest = i - gapFrom + 1;
              longestAt = gapFrom;
            }
          }
        }
        // the figures the run's card and the weather window show: as the snow lies now
        r.snow = least;
        r.snowAt = at * RUN_STEP;
        r.snowMean = sum / r.count;
        r.coverNow = ok / r.count;
        r.gaps = gaps;
        r.bareLength = Math.min(r.length, (r.count - ok) * RUN_STEP);
        r.gapAt = longestAt * RUN_STEP;
        r.gapLength = Math.min(r.length, longest * RUN_STEP);
      } else r.coverNow = undefined;
      const soft = depthAt ? Math.round(Math.min(1, Math.max(0, r.powder - 1) / 5) * 5) / 5 : 0;
      const sig = `${wear}|${soft}|${r.count}|${thin.join('')}|${deep.join(',')}`;
      const was = this.coverOf.get(r.id);
      if (was && was.sig === sig) continue;
      this.coverOf.set(r.id, { sig, wear, soft, thin, deep });
      this.stampCover(r.rect);
    }
    for (const id of this.coverOf.keys()) if (!alive.has(id)) this.coverOf.delete(id);
    for (const id of this.coverKept.keys()) if (!alive.has(id)) this.coverKept.delete(id);
  }

  /** the cells each run's snow is drawn on: see `coverCells` */
  private coverKept = new Map<number, { line: Float32Array; count: number; width: number; mark: number; cells: Int32Array; at: Int32Array }>();

  /**
   * The cells a run's snow is drawn on, and for each the point of the run's line it lies nearest. The
   * snow is looked at every half hour and a run's line hardly ever changes, so they are kept from one
   * look to the next and worked out again only when the line or the width is no longer what it was.
   */
  private coverCells(run: Run): { cells: Int32Array; at: Int32Array } {
    // (a line moved in place would have the same array: what it holds is looked at too)
    let mark = 0;
    for (let p = 0; p < run.count; p++) mark += run.line[p * 3] + run.line[p * 3 + 2] * 1.7;
    const kept = this.coverKept.get(run.id);
    if (kept && kept.line === run.line && kept.count === run.count && kept.width === run.width && kept.mark === mark) return kept;
    const found = this.footprint(run.line, run.count, run.width / 2 + 9);
    const fresh = { line: run.line, count: run.count, width: run.width, mark, cells: Int32Array.from(found), at: Int32Array.from(found, (k) => this.fpIdx[k]) };
    this.coverKept.set(run.id, fresh);
    return fresh;
  }

  /** Rewrite the wear and thin-snow layers inside a block of cells from the runs that cross it. */
  private stampCover(rect: Rect): void {
    const { n, world } = this;
    const w = rect.i1 - rect.i0 + 1;
    // 255: no run has been seen here yet. Where runs overlap the better cover counts (one may have cannons).
    const thinHere = new Uint8Array(w * (rect.j1 - rect.j0 + 1)).fill(255);
    for (let j = rect.j0; j <= rect.j1; j++) {
      for (let i = rect.i0; i <= rect.i1; i++) {
        world.pisteWear[j * n + i] = 0;
        world.pisteSoft[j * n + i] = 0;
        world.pisteDeep[j * n + i] = 255;
      }
    }
    for (const run of this.runs) {
      if (!Resort.hits(run.rect, rect)) continue;
      const c = this.coverOf.get(run.id);
      if (!c || c.thin.length !== run.count) continue;
      const { cells, at } = this.coverCells(run);
      for (let q = 0; q < cells.length; q++) {
        const k = cells[q];
        const i = k % n;
        const j = (k / n) | 0;
        if (i < rect.i0 || i > rect.i1 || j < rect.j0 || j > rect.j1) continue;
        const wear = Math.round(c.wear * 255);
        if (wear > world.pisteWear[k]) world.pisteWear[k] = wear;
        const soft = Math.round(c.soft * 255);
        if (soft > world.pisteSoft[k]) world.pisteSoft[k] = soft;
        const t = (j - rect.j0) * w + (i - rect.i0);
        const thin = Math.round(c.thin[at[q]] * 25.4);
        if (thin < thinHere[t]) thinHere[t] = thin;
        const deep = c.deep[at[q]];
        if (deep !== 255 && (world.pisteDeep[k] === 255 || deep > world.pisteDeep[k])) world.pisteDeep[k] = deep;
      }
    }
    for (let j = rect.j0; j <= rect.j1; j++) {
      for (let i = rect.i0; i <= rect.i1; i++) {
        const v = thinHere[(j - rect.j0) * w + (i - rect.i0)];
        world.pisteThin[j * n + i] = v === 255 ? 0 : v;
      }
    }
    this.emit({ kind: 'cover', rect });
  }

  private freeName(list: string[], used: string[]): string {
    for (const nm of list) if (!used.includes(nm)) return nm;
    return `${list[used.length % list.length]} ${Math.floor(used.length / list.length) + 1}`;
  }

  /**
   * Build a planned run: fell the trees on it and mark it. The ground is left exactly as it is,
   * unless `smooth` asks for the bumps under the run to be eased.
   * @param apply false when restoring a save, where the ground already carries the changes
   */
  addRun(plan: RunPlan, opts: { name?: string; smooth?: boolean; bench?: boolean; record?: boolean; apply?: boolean; groom?: boolean; groomAt?: number; closed?: boolean; cannons?: boolean; snowOn?: boolean; made?: number; gunFrom?: number; gunTo?: number; lights?: boolean; lightsOn?: boolean; id?: number; summerUse?: SummerUse; rule?: RunRule } = {}): Run {
    const act: Action = { label: '', hIdx: [], hOld: [], cIdx: [] };
    const name = opts.name ?? this.freeName(RUN_NAMES, this.runs.map((r) => r.name));
    let p = plan;
    let touched: Rect | null = null;
    if ((opts.smooth || opts.bench) && opts.apply !== false) {
      // a bench first, where the hillside tilts across the run; then the bumps are eased on what is left
      if (opts.bench) touched = this.benchUnder(plan, act);
      const eased = this.smoothUnder(touched ? this.planRun(plan.points, plan.width, true) : plan, act);
      if (eased) touched = touched ? Resort.grow(touched, eased) : eased;
      if (touched) {
        p = this.planRun(plan.points, plan.width, true);
        // the earth the smoothing moved is paid for like any other earthwork
        // (a cell both benched and eased is in the list twice: its first entry holds the height it had)
        const first = new Map<number, number>();
        for (let c = 0; c < act.hIdx.length; c++) if (!first.has(act.hIdx[c])) first.set(act.hIdx[c], act.hOld[c]);
        let moved = 0;
        for (const [k, was] of first) moved += Math.abs(this.world.heights[k] - was);
        p.cost += this.earthCost(moved * this.cell * this.cell, (act as { bench?: number }).bench ?? 0);
      }
    }
    const run: Run = { ...p, id: this.takeId(opts.id), name, smooth: !!opts.smooth, bench: !!opts.bench, groom: opts.groom !== false, groomAt: opts.groomAt ?? 1, closed: !!opts.closed, rule: opts.rule ?? 'auto', use: this.newUse, cover: this.newUse === 'ski' ? 1 : 0, white: this.newUse === 'ski' ? 1 : 0, surface: 1, rect: this.runRect(p.line, p.count, p.width), cannons: !!opts.cannons, snowOn: opts.snowOn !== false, gunFrom: 0, gunTo: p.length, lights: !!opts.lights, lightsOn: opts.lightsOn !== false, made: opts.made ?? 0, kept: 0, keptFrom: 0, keptTo: 0, snow: 60, snowAt: 0, snowTop: 60, snowMean: 60, bare: null, powder: 0, slush: 0, thin: 0, shutLength: 0, walked: 0, making: false, scenery: this.scenery.along(p.line, p.count), summerUse: opts.summerUse ?? 'walk' };
    this.undecided.add(run.id);
    if (opts.gunTo !== undefined) {
      run.gunFrom = clamp(opts.gunFrom ?? 0, 0, p.length);
      run.gunTo = clamp(opts.gunTo, run.gunFrom, p.length);
    }
    const w = this.world;
    for (const k of this.footprint(run.line, run.count, run.width / 2 + 3)) {
      if (!w.cleared[k]) {
        w.cleared[k] = 1;
        act.cIdx.push(k);
      }
    }
    this.runs.push(run);
    if (opts.record !== false) this.felledSince += p.forestArea;
    if (touched) {
      this.emit({ kind: 'heights', rect: touched });
      this.refreshDependents(touched, run.id);
    }
    this.restamp(run.rect);
    this.emit({ kind: 'runs' });
    if (opts.record !== false) {
      act.label = `Build ${name}`;
      act.addedRun = run;
      this.push(act);
    }
    return run;
  }

  /**
   * Where a run tilts across by more than an easy run should, the ground under it is brought
   * toward level across: cut on the uphill side, filled on the other, and blended back into the
   * hillside beyond the piste. Stretches that lie well as they are stay untouched. Returns each
   * cell that would move and by how much.
   */
  private benchCells(plan: RunPlan): { cells: number[]; by: number[]; length: number } {
    const { n, world, cell, half: mapHalf } = this;
    const h = world.heights;
    const line = plan.line;
    const cnt = plan.count;
    const out = { cells: [] as number[], by: [] as number[], length: 0 };
    if (cnt < 8) return out;
    let level = new Float64Array(cnt);
    for (let i = 0; i < cnt; i++) {
      const need = smoothstep(BENCH_FROM, BENCH_FULL, plan.side[i]);
      if (need > 0.5) out.length += RUN_STEP;
      // no more is cut than it takes to bring the tilt down to what an easy run may have;
      // the ends stay as they lie: stations and junctions stand there
      const share = Math.min(0.9, 1 - BENCH_LEAVES / Math.max(BENCH_LEAVES, plan.side[i]));
      level[i] = share * need * smoothstep(0, 5, i) * smoothstep(0, 5, cnt - 1 - i);
    }
    if (out.length < 12) return out;
    for (let pass = 0; pass < 2; pass++) {
      const next = new Float64Array(cnt);
      for (let i = 0; i < cnt; i++) {
        let sum = 0;
        let w = 0;
        for (let q = -3; q <= 3; q++) {
          const j = i + q;
          if (j < 0 || j >= cnt) continue;
          sum += level[j];
          w++;
        }
        // easing in before and after, but never less than the stretch itself needs
        next[i] = Math.max(sum / w, level[i] * 0.9);
      }
      level = next;
    }
    const half = plan.width / 2;
    // a shoulder each side of the piste, then banks as steep as cut banks are
    const shoulder = half + 5;
    const reach = shoulder + 19;
    const cells = this.footprint(line, cnt, reach);
    this.guardPads();
    for (const k of cells) {
      if (this.locked[k] || this.pads[k]) continue;
      const at = this.fpIdx[k];
      if (level[at] < 0.03) continue;
      // the height of the middle of the run abreast of this cell
      const a = Math.max(0, at - 1);
      const b = Math.min(cnt - 1, at + 1);
      const tx = line[b * 3] - line[a * 3];
      const tz = line[b * 3 + 2] - line[a * 3 + 2];
      const tl = Math.hypot(tx, tz) || 1;
      const x = (k % n) * cell - mapHalf;
      const z = ((k / n) | 0) * cell - mapHalf;
      const along = ((x - line[at * 3]) * tx + (z - line[at * 3 + 2]) * tz) / tl;
      const yc = line[at * 3 + 1] + ((line[b * 3 + 1] - line[a * 3 + 1]) / tl) * along;
      const fade = 1 - smoothstep(shoulder, reach, this.fpDist[k]);
      const d = clamp(level[at] * (yc - h[k]) * fade, -BENCH_DEEPEST, BENCH_DEEPEST);
      if (Math.abs(d) < 0.05) continue;
      out.cells.push(k);
      out.by.push(d);
    }
    return out;
  }

  /** The price of the earth moved under a run: `bench` cubic metres of it at the bench's price, the rest as ordinary earthwork. */
  private earthCost(total: number, bench: number): number {
    return Math.round((bench * BENCH_COST + Math.max(0, total - bench) * EARTH_COST) / 100) * 100;
  }

  /** What cutting a run in would take: how much of it needs a bench, the earth to move and what that costs. */
  benchEstimate(plan: RunPlan): { length: number; volume: number; cost: number } {
    const b = this.benchCells(plan);
    let moved = 0;
    for (const d of b.by) moved += Math.abs(d);
    const volume = moved * this.cell * this.cell;
    return { length: b.cells.length ? b.length : 0, volume, cost: Math.round((volume * BENCH_COST) / 100) * 100 };
  }

  /** Cut the bench. `act.bench` gets the cubic metres it moved. */
  private benchUnder(plan: RunPlan, act: Action & { bench?: number }): Rect | null {
    const { n, world } = this;
    const b = this.benchCells(plan);
    let rect: Rect | null = null;
    act.bench = 0;
    for (let c = 0; c < b.cells.length; c++) {
      const k = b.cells[c];
      act.hIdx.push(k);
      act.hOld.push(world.heights[k]);
      world.heights[k] += b.by[c];
      act.bench += Math.abs(b.by[c]) * this.cell * this.cell;
      const i = k % n;
      const j = (k / n) | 0;
      rect = Resort.grow(rect, { i0: i, j0: j, i1: i, j1: j });
    }
    return rect;
  }

  /**
   * Cut a standing run in where it tilts across. Returns what the earthwork costs, 0 if the run
   * lies well enough as it is. One undo puts the hillside back.
   */
  benchRun(id: number): number {
    const run = this.runs.find((r) => r.id === id);
    if (!run) return 0;
    const act: Action = { label: `Cut in ${run.name}`, hIdx: [], hOld: [], cIdx: [], reworked: { run, smooth: run.smooth, bench: run.bench } };
    let touched = this.benchUnder(run, act);
    if (!touched) return 0;
    const eased = this.smoothUnder(this.planRun(run.points, run.width, true), act);
    if (eased) touched = Resort.grow(touched, eased);
    const first = new Map<number, number>();
    for (let c = 0; c < act.hIdx.length; c++) if (!first.has(act.hIdx[c])) first.set(act.hIdx[c], act.hOld[c]);
    let moved = 0;
    for (const [k, was] of first) moved += Math.abs(this.world.heights[k] - was);
    run.smooth = true;
    run.bench = true;
    this.emit({ kind: 'heights', rect: touched });
    this.refreshDependents(touched);
    this.push(act);
    return this.earthCost(moved * this.cell * this.cell, (act as { bench?: number }).bench ?? 0);
  }

  /** Ease the small bumps under a run. The shape of the mountain stays; no bench is cut. */
  private smoothUnder(plan: RunPlan, act: Action): Rect | null {
    const { n, world } = this;
    const h = world.heights;
    const half = plan.width / 2;
    const cells = this.footprint(plan.line, plan.count, half + 10);
    const target = new Float32Array(cells.length);
    for (let c = 0; c < cells.length; c++) {
      const k = cells[c];
      const i = k % n;
      const j = (k / n) | 0;
      let s = 0;
      let cnt = 0;
      for (let dj = -2; dj <= 2; dj++) {
        for (let di = -2; di <= 2; di++) {
          const ii = i + di;
          const jj = j + dj;
          if (ii < 0 || jj < 0 || ii >= n || jj >= n) continue;
          s += h[jj * n + ii];
          cnt++;
        }
      }
      target[c] = s / cnt;
    }
    let rect: Rect | null = null;
    this.guardPads();
    for (let c = 0; c < cells.length; c++) {
      const k = cells[c];
      if (this.locked[k] || this.pads[k]) continue;
      const wgt = (1 - smoothstep(half - 2, half + 10, this.fpDist[k])) * 0.85;
      const nh = h[k] + clamp((target[c] - h[k]) * wgt, -3, 3);
      if (Math.abs(nh - h[k]) < 0.02) continue;
      act.hIdx.push(k);
      act.hOld.push(h[k]);
      h[k] = nh;
      const i = k % n;
      const j = (k / n) | 0;
      rect = Resort.grow(rect, { i0: i, j0: j, i1: i, j1: j });
    }
    return rect;
  }

  /**
   * The founders' earthworks on a run that is meant to be easy: where its pitch holds above
   * `gmax`, the top of the pitch is cut and its foot filled, so the same fall is spread over a
   * longer stretch, and where it tilts across it is levelled part of the way. The hillside either
   * side blends back in. Returns how deep the deepest cut or fill is, 0 if nothing was done:
   * either nothing needed doing, or it would have taken more than `maxDepth` metres.
   */
  private easePitch(plan: RunPlan, gmax: number, maxDepth = 10): number {
    const { n, world } = this;
    const cnt = plan.count;
    if (cnt < 24) return 0;
    const y = new Float64Array(cnt);
    for (let i = 0; i < cnt; i++) y[i] = plan.line[i * 3 + 1];
    const step = (i: number) => Math.hypot(plan.line[i * 3] - plan.line[i * 3 - 3], plan.line[i * 3 + 2] - plan.line[i * 3 - 1]);
    // fill-only and cut-only profiles that never fall faster than gmax; their mean balances the earth
    const fill = y.slice();
    const cut = y.slice();
    for (let i = 1; i < cnt; i++) fill[i] = Math.max(y[i], fill[i - 1] - gmax * step(i));
    for (let i = cnt - 2; i >= 0; i--) cut[i] = Math.min(y[i], cut[i + 1] + gmax * step(i + 1));
    let delta = new Float64Array(cnt);
    let deepest = 0;
    for (let i = 0; i < cnt; i++) {
      // the ends stay as they lie: stations and junctions stand there
      const ends = smoothstep(0, 9, i) * smoothstep(0, 9, cnt - 1 - i);
      delta[i] = ((fill[i] + cut[i]) / 2 - y[i]) * ends;
    }
    for (let pass = 0; pass < 2; pass++) {
      const next = new Float64Array(cnt);
      for (let i = 0; i < cnt; i++) {
        let sum = 0;
        let w = 0;
        for (let q = -3; q <= 3; q++) {
          const j = i + q;
          if (j < 0 || j >= cnt) continue;
          sum += delta[j];
          w++;
        }
        next[i] = sum / w;
      }
      delta = next;
    }
    // Where the run tilts across by more than an easy run should, it is levelled part of the way
    // toward its own centre line: a shallow bench, cut on the uphill side and filled on the other.
    let level = new Float64Array(cnt);
    for (let i = 0; i < cnt; i++) level[i] = 0.45 * smoothstep(0.17, 0.25, plan.side[i]) * smoothstep(0, 9, i) * smoothstep(0, 9, cnt - 1 - i);
    for (let pass = 0; pass < 2; pass++) {
      const next = new Float64Array(cnt);
      for (let i = 0; i < cnt; i++) {
        let sum = 0;
        let w = 0;
        for (let q = -4; q <= 4; q++) {
          const j = i + q;
          if (j < 0 || j >= cnt) continue;
          sum += level[j];
          w++;
        }
        next[i] = sum / w;
      }
      level = next;
    }
    const half = plan.width / 2;
    const reach = half + 38;
    const cells = this.footprint(plan.line, cnt, reach);
    const h = world.heights;
    this.guardPads();
    const moved: number[] = [];
    const by: number[] = [];
    for (const k of cells) {
      if (this.locked[k] || this.pads[k]) continue;
      const at = this.fpIdx[k];
      const fade = 1 - smoothstep(half, reach, this.fpDist[k]);
      const d = (delta[at] + level[at] * (y[at] - h[k])) * fade;
      if (Math.abs(d) < 0.03) continue;
      moved.push(k);
      by.push(d);
      deepest = Math.max(deepest, Math.abs(d));
    }
    // a trim, not a rebuilt mountainside: where it would take deep cuts the run stays as it lies
    if (deepest < 0.3 || deepest > maxDepth) return 0;
    const act: Action = { label: 'Founders’ earthworks', hIdx: [], hOld: [], cIdx: [] };
    let rect: Rect | null = null;
    for (let c = 0; c < moved.length; c++) {
      const k = moved[c];
      act.hIdx.push(k);
      act.hOld.push(h[k]);
      h[k] += by[c];
      const i = k % n;
      const j = (k / n) | 0;
      rect = Resort.grow(rect, { i0: i, j0: j, i1: i, j1: j });
    }
    if (!rect) return 0;
    this.emit({ kind: 'heights', rect });
    this.finishEarthworks(act, rect);
    return deepest;
  }

  removeRun(id: number, record = true): void {
    const idx = this.runs.findIndex((r) => r.id === id);
    if (idx < 0) return;
    const run = this.runs[idx];
    this.runs.splice(idx, 1);
    this.restamp(run.rect);
    this.emit({ kind: 'runs' });
    if (record) this.push({ label: `Remove ${run.name}`, hIdx: [], hOld: [], cIdx: [], removedRun: run });
  }

  // ───────────────────────────── summer trails ─────────────────────────────

  /** A run or a trail, by its number. */
  pathById(id: number): Run | null {
    return this.runs.find((r) => r.id === id) ?? this.trails.find((r) => r.id === id) ?? null;
  }

  /** What a run or a trail is today: skied, walked and ridden as a path, or neither. */
  useOf(r: Run): RunUse {
    return r.use;
  }

  /** What a run laid today begins as, until the snow on it has been looked at: a ski run while anything is skied, else a path. */
  private get newUse(): RunUse {
    return this.runs.length && !this.runs.some((r) => r.use === 'ski') ? 'path' : 'ski';
  }

  /** Nothing is skied today: whatever is open is a path. */
  get summer(): boolean {
    return !this.runs.some((r) => r.use === 'ski');
  }
  /** Something is skied today; and something is walked or ridden as a path. */
  get skiing(): boolean {
    return this.runs.some((r) => r.use === 'ski');
  }
  get walking(): boolean {
    return this.runs.some((r) => r.use === 'path') || this.trails.some((r) => r.use === 'path');
  }

  /**
   * Look at the snow on every run and trail and say what each is today, by its rule. `depthAt`
   * gives the natural snow at a place, cm. Returns those that changed, for the news. A run that
   * the snow decides for becomes a ski run when all of it can be skied, and stays one (with
   * what has lost its snow roped off) until less than a quarter can.
   */
  decideUses(depthAt: (x: number, z: number) => number, all = true, up = false): { run: Run; was: RunUse; now: RunUse }[] {
    const out: { run: Run; was: RunUse; now: RunUse }[] = [];
    for (const r of [...this.runs, ...this.trails]) {
      // (during the day only what is new, or has a new rule, is looked at: nothing else changes under anyone's feet)
      if (r.count < 2 || (!all && !this.undecided.has(r.id))) continue;
      let ski = 0;
      let ready = 0;
      let lying = 0;
      let deep = 0;
      let n = 0;
      // (every point: one bare stretch is enough to keep a run from opening; `longest` is the longest such stretch, in points)
      let gap = 0;
      let longest = 0;
      const openAt = this.rules.openAt;
      for (let i = 0; i < r.count; i++) {
        const d = this.runDepth(r, i, depthAt);
        if (d >= SNOW_MIN) {
          ski++;
          gap = 0;
        } else if (++gap > longest) longest = gap;
        if (d >= openAt) ready++;
        if (d >= PATH_SNOW) lying++;
        if (d >= TRACK_SNOW) deep++;
        n++;
      }
      r.cover = ski / n;
      r.white = lying / n;
      r.ready = ready / n;
      if (r.track) r.trackReady = deep / n;
      // all of it under the snow the owner asks for; or, where short bare stretches may be walked, all but such stretches
      const across = this.rules.walkAcross;
      const whole = ready >= n * SKI_FROM || (across > 0 && longest * RUN_STEP <= across && ready >= n * SKI_FROM_WALKED);
      const was = r.use;
      let now: RunUse;
      // (a cross-country track: its tracks are set while enough snow lies along it, and it is given up when too much of it has gone)
      if (r.trail && r.track && r.rule !== 'path' && deep >= n * (was === 'track' ? TRACK_UNTIL : TRACK_FROM)) now = 'track';
      else if (r.trail) now = r.rule === 'path' || r.white < PATH_CLEAR ? 'path' : 'none';
      else if (r.rule === 'ski') now = 'ski';
      else if (r.rule === 'path') now = r.summerUse === 'rest' ? 'none' : 'path';
      else if (was === 'ski' ? r.cover >= SKI_UNTIL : whole) now = 'ski';
      else now = r.white < PATH_CLEAR && r.summerUse !== 'rest' ? 'path' : 'none';
      // (`up`: a look during the day, when snow has come: a run may be skied from now, and nothing else changes)
      if (up && now !== 'ski') continue;
      if (now !== was) {
        r.use = now;
        out.push({ run: r, was, now });
      }
    }
    if (!up) this.undecided.clear();
    if (out.length) this.emit({ kind: 'uses' });
    return out;
  }
  /** runs and trails laid or given a new rule since the snow on them was last looked at */
  private undecided = new Set<number>();

  /** Who decides what a run is: its snow, or the owner (a ski run, or a path, whatever lies on it). A trail is never skied. */
  setRunRule(id: number, rule: RunRule): void {
    const r = this.pathById(id);
    if (!r || r.rule === rule || (r.trail && rule === 'ski')) return;
    r.rule = rule;
    delete r.back;
    this.undecided.add(r.id);
    this.emit({ kind: 'uses' });
    this.emit({ kind: 'history' });
  }

  /** Change a standing rule. What the snow decides is looked at again at once: ropes come down the same hour, and go up only the next morning. */
  setRules(change: Partial<Rules>): void {
    const next: Rules = { ...this.rules };
    if (change.walkAcross !== undefined && WALK_ACROSS.includes(change.walkAcross)) next.walkAcross = change.walkAcross;
    if (change.openAt !== undefined && OPEN_AT.includes(change.openAt)) next.openAt = change.openAt;
    if (change.gunsTo !== undefined && GUNS_TO.includes(change.gunsTo)) next.gunsTo = change.gunsTo;
    if (change.depot !== undefined && DEPOT_AT.includes(change.depot)) next.depot = change.depot;
    if (change.lightDays === 'all' || change.lightDays === 'busy') next.lightDays = change.lightDays;
    if (change.houses === 'reached' || change.houses === 'always') next.houses = change.houses;
    if (change.quiet === 'queue' || change.quiet === 'set') next.quiet = change.quiet;
    const snow = next.walkAcross !== this.rules.walkAcross || next.openAt !== this.rules.openAt;
    if ((Object.keys(next) as (keyof Rules)[]).every((k) => next[k] === this.rules[k])) return;
    this.rules = next;
    this.holdPace();
    if (snow) {
      for (const r of this.runs) if (r.rule === 'auto') this.undecided.add(r.id);
      this.emit({ kind: 'uses' });
    } else this.emit({ kind: 'status' });
  }

  /**
   * Throw a switch for today only: at the next morning's look it goes back to what it was. A run
   * or a trail: 'auto', 'ski', 'path' or 'shut'; a lift: 'auto', 'open' or 'closed'.
   */
  setToday(kind: 'run' | 'lift', id: number, to: string): void {
    if (kind === 'run') {
      const r = this.pathById(id);
      if (!r) return;
      const back = r.back ?? { rule: r.rule, closed: r.closed };
      if (to === 'shut') this.setRunClosed(id, true);
      else {
        this.setRunClosed(id, false);
        this.setRunRule(id, to as RunRule);
      }
      // (thrown back to where it was: nothing to remember)
      if (r.rule !== back.rule || r.closed !== back.closed) r.back = back;
    } else {
      const l = this.lifts.find((x) => x.id === id);
      if (!l) return;
      const back = l.back ?? l.mode;
      this.setLiftMode(id, to as LiftMode);
      if (l.mode !== back) l.back = back;
    }
    this.emit({ kind: 'status' });
  }
  /** The morning: whatever was switched for a day only goes back to what it was. */
  endToday(): void {
    for (const r of [...this.runs, ...this.trails]) {
      const b = r.back;
      if (!b) continue;
      this.setRunClosed(r.id, b.closed);
      this.setRunRule(r.id, b.rule);
      delete r.back;
    }
    for (const l of this.lifts) {
      const b = l.back;
      if (!b) continue;
      this.setLiftMode(l.id, b);
      delete l.back;
    }
  }

  /** Every switch as it stands now. */
  private planNow(name: string): Plan {
    return {
      name,
      runs: [...this.runs, ...this.trails].map((r) => [r.id, r.back?.rule ?? r.rule, (r.back ? r.back.closed : r.closed) && !this.planHold(r) ? 1 : 0, r.snowOn ? 1 : 0, r.lightsOn ? 1 : 0]),
      lifts: this.lifts.map((l) => [l.id, l.back ?? l.mode, l.days === 'busy' ? 1 : 0]),
      houses: this.buildings.filter((b) => !b.owner && b.kind !== 'parking').map((b) => [b.id, b.open ? 1 : 0]),
    };
  }
  /** Keep every switch as it stands under a name (one of that name is replaced). Null where there is no room for another. */
  savePlan(name: string): Plan | null {
    const clean = name.replace(/\s+/g, ' ').trim().slice(0, 24);
    if (!clean) return null;
    const at = this.plans.findIndex((p) => p.name.toLowerCase() === clean.toLowerCase());
    if (at < 0 && this.plans.length >= PLANS_MOST) return null;
    const plan = this.planNow(clean);
    if (at >= 0) this.plans[at] = plan;
    else this.plans.push(plan);
    this.emit({ kind: 'history' });
    return plan;
  }
  dropPlan(name: string): void {
    const n = this.plans.length;
    this.plans = this.plans.filter((p) => p.name !== name);
    if (this.plans.length !== n) this.emit({ kind: 'history' });
  }
  /** Does everything stand as this plan has it? What was built since is not in it, and what was pulled down is not missed. */
  planStands(p: Plan): boolean {
    const now = this.planNow('');
    const same = <T extends unknown[]>(a: T[], b: T[]): boolean => a.every((x) => {
      const y = b.find((q) => q[0] === x[0]);
      return !y || x.every((v, k) => v === y[k]);
    });
    return same(p.runs, now.runs) && same(p.lifts, now.lifts) && same(p.houses, now.houses);
  }
  /** Set every switch as a plan has it. Returns how many things changed. */
  applyPlan(name: string): number {
    const p = this.plans.find((x) => x.name === name);
    if (!p) return 0;
    let changed = 0;
    for (const [id, rule, shut, guns, lights] of p.runs) {
      const r = this.pathById(id);
      if (!r) continue;
      const was = `${r.rule}${r.closed}${r.snowOn}${r.lightsOn}${r.back ? 1 : 0}`;
      delete r.back;
      if (!this.planHold(r)) this.setRunClosed(id, !!shut);
      this.setRunRule(id, rule);
      if (!r.trail) {
        if (r.cannons && r.snowOn !== !!guns) this.setRunCannons(id, { on: !!guns });
        if (r.lights && r.lightsOn !== !!lights) this.setRunLights(id, { on: !!lights });
      }
      if (was !== `${r.rule}${r.closed}${r.snowOn}${r.lightsOn}0`) changed++;
    }
    for (const [id, mode, busy] of p.lifts) {
      const l = this.lifts.find((x) => x.id === id);
      if (!l) continue;
      const was = `${l.mode}${l.days ?? ''}${l.back ?? ''}`;
      delete l.back;
      this.setLiftMode(id, mode);
      this.setLiftDays(id, busy ? 'busy' : 'all');
      if (was !== `${l.mode}${l.days ?? ''}`) changed++;
    }
    for (const [id, open] of p.houses) {
      const b = this.buildings.find((x) => x.id === id);
      if (!b || b.owner || b.open === !!open) continue;
      this.setBuilding(id, { open: !!open });
      changed++;
    }
    return changed;
  }

  /** The cross-country tracks open today, m; and what setting them this morning costs. */
  get trackLength(): number {
    let m = 0;
    for (const r of this.trails) if (r.use === 'track' && !r.closed) m += r.length;
    return m;
  }
  trackCost(): number {
    return this.trackLength * TRACK_SET_PER_M;
  }

  /** The paths kept open under the snow today: what rolling a track along them costs. */
  winterPathCost(): number {
    let m = 0;
    for (const r of [...this.runs, ...this.trails]) if (r.rule === 'path' && r.use === 'path' && !r.closed && r.white >= PATH_CLEAR) m += r.length;
    return m * WINTER_PATH_PER_M;
  }

  /** What people walk and ride in summer: the pistes that are not rested, and the trails. */
  summerPaths(): Run[] {
    return [...this.runs.filter((r) => r.summerUse !== 'rest'), ...this.trails];
  }

  /**
   * Lay a summer trail through the given points, in the order they were placed: a narrow path on
   * the ground as it is. It may climb or fall (people walk it both ways), it fells nothing but
   * the trees it meets, and it is graded by how steeply it goes, not by any tilt across it.
   */
  planTrail(pointsIn: number[], track = false): RunPlan {
    const w = this.world;
    const p = this.planRun(pointsIn, TRAIL_WIDTH, true);
    p.trail = true;
    if (track) p.track = true;
    const issues: string[] = [];
    const notes: string[] = [];
    p.issues = issues;
    p.notes = notes;
    p.forestArea = 0;
    p.flatLength = 0;
    p.tiltLength = 0;
    p.cost = 0;
    if (p.count < 2) {
      issues.push('Place at least two points');
      return p;
    }
    let outside = false;
    let wet = false;
    let blocked = false;
    let cliff = 0;
    let up = 0;
    let pitch = 0;
    for (let i = 0; i < p.count; i++) {
      const x = p.line[i * 3];
      const z = p.line[i * 3 + 2];
      p.steep[i] = Math.abs(p.along[i]);
      if (p.along[i] < -0.02) up++;
      if (p.steep[i] > 0.7) cliff++;
      if (p.steep[i] > TRACK_STEEPEST) pitch++;
      if (!this.inBounds(x, z, 70)) outside = true;
      if (this.inLake(x, z, p.line[i * 3 + 1])) wet = true;
      if (this.blockedBy(x, z, 2)) blocked = true;
    }
    p.uphillLength = up * RUN_STEP;
    p.maxGrade = gradingPitch(p.steep, 0, p.count);
    p.cls = track ? trackClass(p.maxGrade) : trailClass(p.maxGrade);
    p.difficulty = DIFFICULTIES[p.cls];
    p.cost = Math.max(500, Math.round((p.length * (track ? TRACK_COST_PER_M : TRAIL_COST_PER_M)) / 100) * 100);
    const held = this.heldAlong(p.line, p.count, 3);
    if (held) issues.push(closedWords(held));
    if (p.length < 60) issues.push('Too short: a trail needs at least 60 m');
    if (outside) issues.push('Leaves the resort area');
    if (wet) issues.push('Crosses the lake');
    if (blocked) issues.push('Runs into a building');
    if (cliff * RUN_STEP >= 30) issues.push(`${cliff * RUN_STEP} m of it is too steep for a path (over 70%): take it up in zigzags`);
    else if (track && pitch * RUN_STEP >= 30) issues.push(`${pitch * RUN_STEP} m of it is too steep for a cross-country track (over ${Math.round(TRACK_STEEPEST * 100)}%): keep to the valley floor and the gentle meadows, or go round`);
    if (issues.length) return p;
    if (track) notes.push(`Tracks are set on it while ${TRACK_SNOW} cm of snow lie along it; the rest of the year it is a footpath`);
    // where it leads: a view at either end is somewhere to walk to
    const last = p.count - 1;
    for (const i of [0, last]) {
      const v = this.scenery.open01(p.line[i * 3], p.line[i * 3 + 2]);
      if (v >= VIEW_FINE) notes.push(`${i === 0 ? 'Starts' : 'Ends'} at a ${viewWord(v)} view: walkers come out here to stand and look`);
    }
    // and whether anyone could get onto it
    const joined = (x: number, z: number): boolean => {
      if (Math.hypot(x - w.village.x, z - w.village.z) <= w.village.r + 220) return true;
      if (w.hamlet && Math.hypot(x - w.hamlet.x, z - w.hamlet.z) <= w.hamlet.r + 260) return true;
      for (const g of this.waysIn()) if (g.id >= 0 && Math.hypot(x - g.x, z - g.z) <= 240) return true;
      for (const l of this.lifts) if (!onSnow(l.type)) for (const s of l.stations) if (Math.hypot(s.x - x, s.z - z) <= 150) return true;
      for (const r of [...this.runs, ...this.trails]) if (r.count >= 2 && r.line !== p.line && Resort.nearestOn(r, x, z).d <= Math.max(r.width / 2, 8) + 4) return true;
      for (const b of this.buildings) if (servesGuests(BUILDING_TYPES[b.kind]) && Math.hypot(b.x - x, b.z - z) <= 90) return true;
      return false;
    };
    let any = joined(p.line[0], p.line[2]) || joined(p.line[last * 3], p.line[last * 3 + 2]);
    if (!any) any = this.linksOf(p, -1, [...this.runs, ...this.trails]).length > 0;
    if (!any) notes.push('It touches nothing yet: start it at a lift station, on a run or another trail, at a hut or in the village, or nobody can get onto it');
    return p;
  }

  addTrail(plan: RunPlan, opts: { name?: string; record?: boolean; id?: number; use?: SummerUse; fit?: boolean; rule?: RunRule; closed?: boolean } = {}): Run {
    const act: Action = { label: '', hIdx: [], hOld: [], cIdx: [] };
    const name = opts.name ?? this.freeName(plan.track ? TRACK_NAMES : TRAIL_NAMES, this.trails.map((r) => r.name));
    const use: SummerUse = opts.use === 'bike' || opts.use === 'both' ? opts.use : 'walk';
    const run: Run = { ...plan, id: this.takeId(opts.id), name, summerUse: use, trail: true, smooth: false, bench: false, groom: false, groomAt: 1, closed: !!opts.closed, rule: opts.rule === 'path' ? 'path' : 'auto', use: opts.rule === 'path' || this.newUse !== 'ski' ? 'path' : 'none', cover: 0, white: this.newUse === 'ski' ? 1 : 0, surface: 1, rect: this.runRect(plan.line, plan.count, plan.width), cannons: false, snowOn: false, gunFrom: 0, gunTo: plan.length, lights: false, lightsOn: false, made: 0, kept: 0, keptFrom: 0, keptTo: 0, snow: 0, snowAt: 0, snowTop: 0, snowMean: 0, bare: null, powder: 0, slush: 0, thin: 0, shutLength: 0, walked: 0, making: false, scenery: this.scenery.along(plan.line, plan.count) };
    this.undecided.add(run.id);
    // the trees that stand on the path itself come down, and no more
    const w = this.world;
    for (const k of this.footprint(run.line, run.count, 3)) {
      if (!w.cleared[k]) {
        w.cleared[k] = 1;
        act.cIdx.push(k);
      }
    }
    if (opts.fit || use !== 'walk') run.bikeFit = true;
    this.trails.push(run);
    if (act.cIdx.length) this.emit({ kind: 'layers', rect: run.rect });
    this.emit({ kind: 'runs' });
    if (opts.record !== false) {
      act.label = `Build ${name}`;
      act.addedTrail = run;
      this.push(act);
    }
    return run;
  }

  removeTrail(id: number, record = true): void {
    const idx = this.trails.findIndex((r) => r.id === id);
    if (idx < 0) return;
    const run = this.trails[idx];
    this.trails.splice(idx, 1);
    this.emit({ kind: 'runs' });
    if (record) this.push({ label: `Remove ${run.name}`, hIdx: [], hOld: [], cIdx: [], removedTrail: run });
  }

  /** What a run or a trail is used for in summer. A trail is never rested: it is there to be walked or ridden. */
  setSummerUse(id: number, use: SummerUse): void {
    const r = this.pathById(id);
    if (!r || r.summerUse === use || (r.trail && use === 'rest')) return;
    r.summerUse = use;
    if (use === 'bike' || use === 'both') r.bikeFit = true;
    this.undecided.add(r.id);
    this.emit({ kind: 'runs' });
    this.emit({ kind: 'uses' });
    this.emit({ kind: 'history' });
  }

  /** What shaping a run or a trail for bikes costs: nothing once it has been done. */
  bikeFitCost(r: Run): number {
    return r.bikeFit ? 0 : Math.max(500, Math.round((r.length * BIKE_FIT_PER_M) / 100) * 100);
  }

  /** The trail under a point on the map, if any; else the run. */
  pathAt(x: number, z: number): Run | null {
    let best: Run | null = null;
    let bestD = 7;
    for (const r of this.trails) {
      if (!this.nearRect(r.rect, x, z, 8)) continue;
      const d = Resort.nearestOn(r, x, z).d;
      if (d < bestD) {
        bestD = d;
        best = r;
      }
    }
    return best ?? this.runAt(x, z);
  }

  /** The run under a point on the map, if any. */
  runAt(x: number, z: number): Run | null {
    let best: Run | null = null;
    let bestD = Infinity;
    for (const r of this.runs) {
      for (let i = 0; i < r.count; i++) {
        const d = Math.hypot(r.line[i * 3] - x, r.line[i * 3 + 2] - z);
        if (d < r.width / 2 + 3 && d < bestD) {
          bestD = d;
          best = r;
        }
      }
    }
    return best;
  }

  /** The closest point of a run's centre line to a point on the map. */
  static nearestOn(r: RunPlan, x: number, z: number): { x: number; z: number; i: number; d: number } {
    let best = { x: r.line[0], z: r.line[2], i: 0, d: Infinity };
    for (let i = 0; i < r.count - 1; i++) {
      const ax = r.line[i * 3];
      const az = r.line[i * 3 + 2];
      const dx = r.line[i * 3 + 3] - ax;
      const dz = r.line[i * 3 + 5] - az;
      const f = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1), 0, 1);
      const px = ax + dx * f;
      const pz = az + dz * f;
      const d = Math.hypot(x - px, z - pz);
      if (d < best.d) best = { x: px, z: pz, i: f > 0.5 ? i + 1 : i, d };
    }
    return best;
  }

  /** Is the point within `pad` metres of the box around a run? A cheap test before the exact ones. */
  private nearRect(r: Rect, x: number, z: number, pad: number): boolean {
    const { cell, half } = this;
    return x >= r.i0 * cell - half - pad && x <= r.i1 * cell - half + pad && z >= r.j0 * cell - half - pad && z <= r.j1 * cell - half + pad;
  }

  /**
   * Where a point being placed would join an existing run: on the piste, pulled to its centre
   * line. Null when no run is under the point.
   */
  snapToRun(x: number, z: number, reach = 14, among: Run[] = this.runs): { x: number; z: number; run: Run; i: number } | null {
    let best: { x: number; z: number; run: Run; i: number } | null = null;
    let bestD = Infinity;
    for (const r of among) {
      const lim = Math.max(reach, r.width / 2);
      if (!this.nearRect(r.rect, x, z, lim)) continue;
      const n = Resort.nearestOn(r, x, z);
      if (n.d <= lim && n.d < bestD) {
        bestD = n.d;
        best = { x: n.x, z: n.z, run: r, i: n.i };
      }
    }
    return best;
  }

  /**
   * The other runs a run (or a plan) meets: the ones it starts on, ends on, or passes over.
   * Worked out from where the lines lie, so it is always current.
   */
  linksOf(p: RunPlan, self = -1, among: Run[] = this.runs): RunLink[] {
    const out: RunLink[] = [];
    const n = p.count;
    if (n < 2) return out;
    const L = p.line;
    for (const r of among) {
      if (r.id === self || r.count < 2) continue;
      // (a path is narrow: something that ends within a few steps of it has joined it)
      const reach = Math.max(r.width / 2, 8);
      // ends that lie on the other piste
      let head = 0;
      let tail = 0;
      // the stretch near a joined end runs along the other piste: not a crossing
      const guard = Math.ceil((reach + 14) / RUN_STEP);
      if (this.nearRect(r.rect, L[0], L[2], reach)) {
        const a = Resort.nearestOn(r, L[0], L[2]);
        if (a.d <= reach) {
          out.push({ run: r, kind: 'start', at: 0, on: a.i });
          head = guard;
        }
      }
      if (this.nearRect(r.rect, L[(n - 1) * 3], L[(n - 1) * 3 + 2], reach)) {
        const b = Resort.nearestOn(r, L[(n - 1) * 3], L[(n - 1) * 3 + 2]);
        if (b.d <= reach) {
          out.push({ run: r, kind: 'end', at: n - 1, on: b.i });
          tail = guard;
        }
      }
      // places where this line passes over the other's centre line
      for (let i = head; i < n - 1 - tail; i++) {
        const ax = L[i * 3];
        const az = L[i * 3 + 2];
        if (!this.nearRect(r.rect, ax, az, RUN_STEP)) continue;
        const bx = L[i * 3 + 3];
        const bz = L[i * 3 + 5];
        for (let j = 0; j < r.count - 1; j++) {
          const cx = r.line[j * 3];
          const cz = r.line[j * 3 + 2];
          if (Math.abs(cx - ax) > 2 * RUN_STEP + 1 || Math.abs(cz - az) > 2 * RUN_STEP + 1) continue;
          const dx = r.line[j * 3 + 3];
          const dz = r.line[j * 3 + 5];
          const o1 = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
          const o2 = (bx - ax) * (dz - az) - (bz - az) * (dx - ax);
          const o3 = (dx - cx) * (az - cz) - (dz - cz) * (ax - cx);
          const o4 = (dx - cx) * (bz - cz) - (dz - cz) * (bx - cx);
          if (o1 * o2 < 0 && o3 * o4 < 0) {
            out.push({ run: r, kind: 'cross', at: i, on: j });
            // one crossing, however the two lines weave while they overlap
            i += guard;
            break;
          }
        }
      }
    }
    return out;
  }

  // ───────────────────────────── lifts ─────────────────────────────

  /** Mean ground height where a station will stand. */
  private padHeight(x: number, z: number): number {
    let s = 0;
    for (let a = 0; a < 8; a++) s += this.world.heightAt(x + Math.cos(a * 0.7854) * 10, z + Math.sin(a * 0.7854) * 10);
    return (s + this.world.heightAt(x, z)) / 9;
  }

  /**
   * Stand the towers of one straight stretch of line. The cable wants to ride a smooth curve
   * that stays clear of the ground, so towers come out short on crests and tall in hollows;
   * they stand closer together where the ground bulges and reach further across a dip.
   */
  private fitTowers(t: LiftType, ax: number, az: number, ux: number, uz: number, len: number, cableA: number, cableB: number): { tw: { s: number; g: number; h: number }[]; stuck: boolean } {
    const w = this.world;
    const ground = (s: number) => w.heightAt(ax + ux * s, az + uz * s);
    const N = Math.max(2, Math.round(len / 6));
    const ds = len / N;
    const g = new Float64Array(N + 1);
    for (let i = 0; i <= N; i++) g[i] = ground(i * ds);
    // the height the cable would like to ride at
    const floor = t.clearance + cableSag(t.towerSpacing) + 0.6;
    const c = new Float64Array(N + 1);
    for (let i = 0; i <= N; i++) c[i] = g[i] + Math.max(floor, t.towerHeight);
    c[0] = cableA;
    c[N] = cableB;
    const r = Math.max(2, Math.round((t.towerSpacing * 0.45) / ds));
    const sum = new Float64Array(N + 2);
    for (let it = 0; it < 10; it++) {
      for (let i = 0; i <= N; i++) sum[i + 1] = sum[i] + c[i];
      for (let i = 1; i < N; i++) {
        const lo = Math.max(0, i - r);
        const hi = Math.min(N, i + r);
        c[i] = Math.max((sum[hi + 1] - sum[lo]) / (hi - lo + 1), g[i] + floor);
      }
    }
    const minH = t.clearance + 0.8;
    const hAt = (i: number) => clamp(c[i] - g[i], minH, t.maxTowerHeight);
    /** does a cable hung between two samples keep its clearance all the way? */
    const clear = (i0: number, y0: number, i1: number, y1: number): boolean => {
      const sag = cableSag((i1 - i0) * ds);
      for (let k = i0 + 1; k < i1; k++) {
        const f = (k - i0) / (i1 - i0);
        if (lerp(y0, y1, f) - sag * 4 * f * (1 - f) - g[k] < t.clearance) return false;
      }
      return true;
    };
    // the first tower stands just outside the station; the long saddle of a 3S needs more room
    const lead = Math.min(t.look === 'tricable' ? 64 : 26, len * 0.14);
    const iLead = Math.max(1, Math.round(lead / ds));
    const iEnd = N - iLead;
    const idx: number[] = [];
    if (iEnd <= iLead) idx.push(Math.round(N / 2));
    else {
      const nominal = Math.max(3, Math.round(t.towerSpacing / ds));
      const least = Math.max(2, Math.round(Math.min(36, t.towerSpacing * 0.5) / ds));
      let cur = iLead;
      idx.push(cur);
      while (iEnd - cur > nominal * 1.4) {
        const y0 = g[cur] + hAt(cur);
        const far = Math.min(cur + nominal, iEnd - least);
        // the usual spacing, or as far as the ground lets the cable reach
        let pick = cur + least;
        for (let k = far; k > cur + least; k--) {
          if (clear(cur, y0, k, g[k] + hAt(k))) {
            pick = k;
            break;
          }
        }
        // a tower in a hollow would be tall: reach across to lower ground if the cable can
        if (pick === cur + nominal && c[pick] - g[pick] > t.towerHeight * 1.45) {
          let best = c[pick] - g[pick];
          for (let k = pick + 1; k <= Math.min(iEnd - least, cur + Math.round(nominal * 1.65)); k++) {
            const hk = c[k] - g[k];
            if (hk < best - 0.5 && clear(cur, y0, k, g[k] + hAt(k))) {
              best = hk;
              pick = k;
            }
          }
        }
        idx.push(pick);
        cur = pick;
      }
      if (iEnd - cur >= least) idx.push(iEnd);
      else if (idx.length > 1) idx[idx.length - 1] = iEnd;
    }
    const tw = idx.map((i) => ({ s: i * ds, g: g[i], h: hAt(i) }));
    // On a crest the ground falls away on both sides, so the tower there can be short; let every
    // tower come down as far as the spans beside it stay clear.
    const endY = (k: number) => (k < 0 ? cableA : k >= tw.length ? cableB : tw[k].g + tw[k].h);
    const endI = (k: number) => (k < 0 ? 0 : k >= tw.length ? N : idx[k]);
    for (let pass = 0; pass < 2; pass++) {
      for (let k = 0; k < tw.length; k++) {
        while (tw[k].h - 0.5 >= minH) {
          tw[k].h -= 0.5;
          if (clear(endI(k - 1), endY(k - 1), idx[k], endY(k)) && clear(idx[k], endY(k), endI(k + 1), endY(k + 1))) continue;
          tw[k].h += 0.5;
          break;
        }
      }
    }

    // Check against the ground itself and mend what is left: a new tower where there is room, else a taller one.
    let stuck = false;
    for (let pass = 0; pass < 90; pass++) {
      let worst = 0.02;
      let span = -2;
      let at = 0;
      for (let i = -1; i < tw.length; i++) {
        const s0 = i < 0 ? 0 : tw[i].s;
        const y0 = i < 0 ? cableA : tw[i].g + tw[i].h;
        const s1 = i + 1 >= tw.length ? len : tw[i + 1].s;
        const y1 = i + 1 >= tw.length ? cableB : tw[i + 1].g + tw[i + 1].h;
        const sp = s1 - s0;
        const sag = cableSag(sp);
        const steps = Math.max(2, Math.ceil(sp / 8));
        for (let k = 1; k < steps; k++) {
          const f = k / steps;
          const s = s0 + sp * f;
          const lack = t.clearance - (lerp(y0, y1, f) - sag * 4 * f * (1 - f) - ground(s));
          if (lack > worst) {
            worst = lack;
            span = i;
            at = s;
          }
        }
      }
      if (span < -1) break;
      const s0 = span < 0 ? 0 : tw[span].s;
      const s1 = span + 1 >= tw.length ? len : tw[span + 1].s;
      const room = Math.min(42, t.towerSpacing * 0.45);
      if (at - s0 >= room && s1 - at >= room && tw.length < 90) {
        tw.splice(span + 1, 0, { s: at, g: ground(at), h: Math.max(minH, t.towerHeight * 0.8) });
        continue;
      }
      const lo = span >= 0 ? tw[span] : null;
      const hi = span + 1 < tw.length ? tw[span + 1] : null;
      const pick = [lo, hi].filter((x): x is { s: number; g: number; h: number } => !!x && x.h < t.maxTowerHeight).sort((m, o) => Math.abs(m.s - at) - Math.abs(o.s - at))[0];
      if (!pick) {
        stuck = true;
        break;
      }
      pick.h = Math.min(t.maxTowerHeight, pick.h + worst * 0.8 + 0.6);
    }
    return { tw, stuck };
  }

  /**
   * Plan a lift through the given points: the first and last are its stations, any in between
   * are angle stations where the line bends. Works out which end is the base, where the towers
   * go and how tall they must be for the cable to clear the ground. Nothing is changed.
   */
  planLift(type: LiftTypeId, ptsIn: { x: number; z: number }[], keepOrder = false, fresh = false): LiftPlan {
    const w = this.world;
    const t = LIFT_TYPES[type];
    // to the decimetre, as a save file keeps them; a point clicked twice counts once
    let pts: { x: number; z: number }[] = [];
    for (const p of ptsIn) {
      const q = { x: Math.round(p.x * 10) / 10, z: Math.round(p.z * 10) / 10 };
      const last = pts[pts.length - 1];
      if (!last || Math.hypot(q.x - last.x, q.z - last.z) > 0.5) pts.push(q);
    }
    if (!keepOrder && pts.length >= 2 && w.heightAt(pts[0].x, pts[0].z) > w.heightAt(pts[pts.length - 1].x, pts[pts.length - 1].z)) pts = pts.reverse();
    const issues: string[] = [];
    const notes: string[] = [];
    const m = pts.length;
    const stations: LiftStation[] = [];
    if (m < 2) {
      const p = pts[0] ?? { x: 0, z: 0 };
      const st: LiftStation = { x: p.x, y: w.heightAt(p.x, p.z), z: p.z, inx: 1, inz: 0, outx: 1, outz: 0 };
      issues.push('Pick where the lift ends');
      return { type, stations: [st, st], base: st, top: st, towers: [], spans: [0], length: 0, rise: 0, rideTime: 0, capacity: liftCapacity(t), forestArea: 0, cost: 0, issues, notes, exposure: 1, windShut: 0 };
    }
    // direction and length of each straight stretch
    const dir: { x: number; z: number; len: number }[] = [];
    for (let i = 0; i < m - 1; i++) {
      const dx = pts[i + 1].x - pts[i].x;
      const dz = pts[i + 1].z - pts[i].z;
      const len = Math.hypot(dx, dz) || 1;
      dir.push({ x: dx / len, z: dz / len, len });
    }
    const padA = stationPad(type, 'base');
    const padB = stationPad(type, 'top');
    for (let i = 0; i < m; i++) {
      const din = dir[Math.max(0, i - 1)];
      const dout = dir[Math.min(m - 2, i)];
      const y = i === 0 ? this.padHeight(pts[0].x - dout.x * padA.back, pts[0].z - dout.z * padA.back) : i === m - 1 ? this.padHeight(pts[i].x + din.x * padB.back, pts[i].z + din.z * padB.back) : this.padHeight(pts[i].x, pts[i].z);
      stations.push({ x: pts[i].x, y, z: pts[i].z, inx: din.x, inz: din.z, outx: dout.x, outz: dout.z });
    }
    let length = 0;
    for (const d of dir) length += d.len;
    const base = stations[0];
    const top = stations[m - 1];
    const exposure = this.wind.alongLine(pts);
    const plan: LiftPlan = { type, stations, base, top, towers: [], spans: [], length, rise: top.y - base.y, rideTime: length / t.speed, capacity: liftCapacity(t), forestArea: 0, cost: 0, issues, notes, exposure, windShut: this.wind.shutShare(t.windLimit, exposure) };

    let stuck = false;
    for (let i = 0; i < m - 1; i++) {
      const d = dir[i];
      const fit = this.fitTowers(t, pts[i].x, pts[i].z, d.x, d.z, d.len, stations[i].y + t.cableHeight, stations[i + 1].y + t.cableHeight);
      stuck = stuck || fit.stuck;
      // (a conveyor lies on the snow: nothing stands along it)
      if (t.look === 'carpet') {
        plan.spans.push(0);
        continue;
      }
      for (const o of fit.tw) plan.towers.push({ x: pts[i].x + d.x * o.s, y: o.g, z: pts[i].z + d.z * o.s, height: o.h, ux: d.x, uz: d.z });
      plan.spans.push(fit.tw.length);
    }

    if (this.forest) {
      let area = 0;
      for (let i = 0; i < m - 1; i++) {
        const steps = Math.ceil(dir[i].len / this.cell);
        for (let k = 0; k <= steps; k++) {
          const x = pts[i].x + (dir[i].x * dir[i].len * k) / steps;
          const z = pts[i].z + (dir[i].z * dir[i].len * k) / steps;
          const ci = Math.round((x + this.half) / this.cell);
          const cj = Math.round((z + this.half) / this.cell);
          const kk = cj * this.n + ci;
          if (kk >= 0 && kk < this.forest.length && !w.cleared[kk]) area += this.forest[kk];
        }
      }
      plan.forestArea = area * this.cell * t.corridor * 2;
    }
    const bends = m - 2;
    plan.cost = Math.round((t.costStation * (2 + bends * 0.55) + t.costPerMetre * length + t.costPerTower * plan.towers.length + plan.forestArea * 0.55) / 1000) * 1000;

    const lname = liftNoun(t, true);
    const Lname = lname[0].toUpperCase() + lname.slice(1);
    if (length < t.minLength) issues.push(`Too short: ${lname} needs ${t.minLength} m`);
    if (length > t.maxLength) issues.push(`Too long: ${lname} reaches ${t.maxLength} m`);
    if (bends > t.maxBends) issues.push(t.maxBends === 0 ? `${Lname} has two stations and runs straight between them` : `${Lname} can have ${t.maxBends === 1 ? 'one mid-station' : `${t.maxBends} mid-stations`} at most`);
    for (let i = 0; i < m - 1; i++) {
      if (m > 2 && dir[i].len < 110) issues.push('Two stations are too close together: 110 m at least');
      if (Math.abs(stations[i + 1].y - stations[i].y) / dir[i].len > t.maxGrade) issues.push(m > 2 ? 'One stretch is too steep for this lift' : 'Too steep for this lift');
    }
    for (let i = 1; i < m - 1; i++) {
      if (dir[i - 1].x * dir[i].x + dir[i - 1].z * dir[i].z < 0.34) issues.push('The line turns too sharply: 70° at a mid-station is the most');
    }
    if (stuck) issues.push('The cable cannot clear the ground: move a station');
    for (let i = 0; i < m; i++) {
      const s = stations[i];
      const pad = stationPad(type, i === 0 ? 'base' : i === m - 1 ? 'top' : 'mid');
      const cx = i === 0 ? s.x - s.outx * pad.back : s.x + s.inx * pad.back;
      const cz = i === 0 ? s.z - s.outz * pad.back : s.z + s.inz * pad.back;
      if (!this.inBounds(cx, cz, 110)) issues.push('A station is outside the resort area');
      else if (this.inLake(cx, cz, w.heightAt(cx, cz))) issues.push('A station is in the lake');
      else if (this.blockedBy(cx, cz, pad.rIn * 0.8)) issues.push('A station is on top of a building');
      else if (w.slopeAt(cx, cz) > 0.8) issues.push('A station site is too steep');
      else if (this.roadDistance(cx, cz) < pad.rIn * 0.8 + 6) issues.push('A station is on a road: put it beside the road');
      else {
        const ride = this.rideUnder(cx, cz, pad.rIn * 0.8);
        if (ride) issues.push(`A station is on ${ride}`);
      }
    }
    // land the council keeps closed: no station on it, no line across it
    if (this.reserved) {
      let heldBy: string | null = null;
      for (let i = 0; i < m && !heldBy; i++) heldBy = this.reserved(stations[i].x, stations[i].z, 30);
      for (let i = 0; i + 1 < m && !heldBy; i++) for (let q = 1; q < 12 && !heldBy; q++) heldBy = this.reserved(stations[i].x + ((stations[i + 1].x - stations[i].x) * q) / 12, stations[i].z + ((stations[i + 1].z - stations[i].z) * q) / 12, t.corridor);
      if (heldBy) issues.push(closedWords(heldBy));
    }
    // the rope may not run through the wire of a zip line
    for (const o of this.buildings) {
      if (o.kind !== 'zip') continue;
      const zl = this.zipOf(o);
      for (let q = 0; q <= 24; q++) {
        const p = zipAt(zl, q / 24);
        if (this.lineDistance({ stations } as unknown as Lift, p[0], p[2]) >= t.lineOffset + 10) continue;
        issues.push(`The line would run into the wire of ${o.name}`);
        break;
      }
    }
    for (const tw of plan.towers) {
      if (this.inLake(tw.x, tw.z, tw.y)) {
        issues.push('A tower would stand in the lake');
        break;
      }
    }
    if (t.surface) {
      // riders are pulled up the snow: the track itself has to be skiable all the way
      const d = dir[0];
      let dip = 0;
      let steepRun = 0;
      let steepest = 0;
      let tilt = 0;
      const stepLen = 10;
      for (let s = 20; s <= d.len - 20; s += stepLen) {
        const x = pts[0].x + d.x * s;
        const z = pts[0].z + d.z * s;
        const along = (w.heightAt(x + d.x * 15, z + d.z * 15) - w.heightAt(x - d.x * 15, z - d.z * 15)) / 30;
        const across = Math.abs(w.heightAt(x - d.z * 10, z + d.x * 10) - w.heightAt(x + d.z * 10, z - d.x * 10)) / 20;
        if (along < -0.03) dip += stepLen;
        if (along > 0.5) {
          steepRun += stepLen;
          steepest = Math.max(steepest, steepRun);
        } else steepRun = 0;
        if (across > 0.2) tilt += stepLen;
        if (this.inLake(x, z, w.heightAt(x, z))) dip = 999;
      }
      if (dip >= 20) issues.push(`${Lname} must climb all the way: this line dips`);
      if (fresh) {
        // a track on the snow needs the snow to itself: a new one may not cross another's, or lie along it
        let clash = '';
        for (const o of this.lifts) {
          if (!onSnow(o.type)) continue;
          for (let s = 0; s <= d.len && !clash; s += 5) if (this.lineDistance(o, pts[0].x + d.x * s, pts[0].z + d.z * s) < 7) clash = o.name;
          if (clash) break;
        }
        if (clash) issues.push(`The track would run into the track of ${clash}: people pulled up the snow need it to themselves`);
      }
      if (steepest >= 30) issues.push('Too steep to be pulled up: over 50% for a stretch');
      if (tilt >= 40) notes.push(`${tilt} m of the track tilts sideways: beginners will fall off there`);
    }
    if (plan.rise < 20 && length >= t.minLength) notes.push('Hardly climbs: skiers gain little height');
    const days = plan.windShut * SEASON_DAYS;
    if (days >= 2) notes.push(`An exposed line: wind would stop it about ${Math.round(days)} of the winter's ${SEASON_DAYS} days`);
    {
      const names: string[] = [];
      for (const tw of plan.towers) for (const p of this.avalanches.pathsAt(tw.x, tw.z)) if (!names.includes(p.name)) names.push(p.name);
      if (names.length) notes.push(`${names.length === 1 ? 'A tower stands' : 'Towers stand'} in the avalanche path${names.length > 1 ? 's' : ''} ${names.slice(0, 3).join(', ')}: a big slide would break ${names.length === 1 ? 'it' : 'them'}`);
    }
    return plan;
  }

  private liftRect(pl: LiftPlan): Rect {
    let r: Rect | null = null;
    for (let i = 0; i < pl.stations.length - 1; i++) r = Resort.grow(r, this.rectAround(pl.stations[i].x, pl.stations[i].z, pl.stations[i + 1].x, pl.stations[i + 1].z, 60));
    return r!;
  }

  /** Centre and size of the level ground under each station of a lift. */
  private padsOf(pl: LiftPlan): { x: number; z: number; y: number; rIn: number; rOut: number }[] {
    const m = pl.stations.length;
    return pl.stations.map((s, i) => {
      const pad = stationPad(pl.type, i === 0 ? 'base' : i === m - 1 ? 'top' : 'mid');
      return i === 0 ? { x: s.x - s.outx * pad.back, z: s.z - s.outz * pad.back, y: s.y, rIn: pad.rIn, rOut: pad.rOut } : { x: s.x + s.inx * pad.back, z: s.z + s.inz * pad.back, y: s.y, rIn: pad.rIn, rOut: pad.rOut };
    });
  }

  /** Build a planned lift: level a pad for each station and cut the line through the forest. */
  addLift(plan: LiftPlan, opts: { name?: string; record?: boolean; apply?: boolean; addons?: AddonId[]; mode?: LiftMode; summer?: boolean; pace?: LiftPace | 'auto'; paceNow?: LiftPace; shut?: boolean[]; id?: number } = {}): Lift {
    const t = LIFT_TYPES[plan.type];
    const w = this.world;
    const act: Action = { label: '', hIdx: [], hOld: [], cIdx: [] };
    const name = opts.name ?? this.freeName(plan.type === 'carpet' ? CARPET_NAMES : LIFT_NAMES, this.lifts.map((l) => l.name));
    let touched: Rect | null = null;
    let cleared: Rect | null = null;
    const clear = (k: number) => {
      if (!w.cleared[k]) {
        w.cleared[k] = 1;
        act.cIdx.push(k);
      }
    };
    for (const pad of this.padsOf(plan)) {
      if (opts.apply !== false) {
        const r = this.forCircle(pad.x, pad.z, pad.rOut, (k, d) => {
          if (this.locked[k]) return;
          const wgt = 1 - smoothstep(pad.rIn, pad.rOut, d);
          const nh = lerp(w.heights[k], pad.y, wgt);
          if (Math.abs(nh - w.heights[k]) < 0.02) return;
          act.hIdx.push(k);
          act.hOld.push(w.heights[k]);
          w.heights[k] = nh;
        });
        touched = Resort.grow(touched, r);
      }
      cleared = Resort.grow(cleared, this.forCircle(pad.x, pad.z, pad.rIn + 6, clear));
    }
    // the line cut through the forest
    for (let i = 0; i < plan.stations.length - 1; i++) {
      const a = plan.stations[i];
      const b = plan.stations[i + 1];
      const steps = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / (this.cell * 0.5));
      for (let k = 0; k <= steps; k++) cleared = Resort.grow(cleared, this.forCircle(a.x + ((b.x - a.x) * k) / steps, a.z + ((b.z - a.z) * k) / steps, t.corridor, clear));
    }
    const final = opts.apply !== false ? this.planLift(plan.type, plan.stations, true) : plan;
    const addons = (opts.addons ?? []).filter((a) => t.addons.includes(a));
    const pace = onSnow(plan.type) ? 'full' : (opts.pace ?? 'full');
    const lift: Lift = { ...final, id: this.takeId(opts.id), name, rect: this.liftRect(final), addons, mode: opts.mode ?? 'auto', status: 'running', idle: false, windNow: 0, summer: opts.summer ?? !onSnow(plan.type), pace, paceNow: onSnow(plan.type) ? 'full' : (opts.paceNow ?? (pace === 'auto' ? 'half' : pace)), sections: [] };
    this.fitSections(lift, opts.shut);
    this.fitPace(lift);
    this.settle(lift);
    this.settle(lift);
    this.lifts.push(lift);
    if (opts.record !== false) this.felledSince += plan.forestArea;
    if (touched && act.hIdx.length) {
      this.emit({ kind: 'heights', rect: touched });
      this.refreshDependents(touched, -1, lift.id);
    }
    if (cleared) this.emit({ kind: 'layers', rect: cleared });
    this.emit({ kind: 'lifts' });
    if (opts.record !== false) {
      act.label = `Build ${name}`;
      act.addedLift = lift;
      this.push(act);
    }
    return lift;
  }

  /**
   * What rebuilding a standing lift as another kind would take. The line stays where it is: the
   * forest is already cut and the sites are level, and the old machinery is taken in part exchange.
   */
  planUpgrade(l: Lift, type: LiftTypeId): { plan: LiftPlan; addons: AddonId[]; credit: number; cost: number } {
    const plan = this.planLift(type, l.stations, true);
    // extras the new kind can carry are fitted to its chairs or cabins as well
    const addons = l.addons.filter((a) => LIFT_TYPES[type].addons.includes(a));
    const extras = addons.reduce((s, a) => s + this.addonCost(plan, a), 0);
    const had = l.cost + l.addons.reduce((s, a) => s + this.addonCost(l, a), 0);
    const credit = Math.round((had * UPGRADE_CREDIT) / 1000) * 1000;
    const cost = Math.max(Math.round((plan.cost * 0.25) / 1000) * 1000, plan.cost + extras - credit);
    return { plan, addons, credit, cost };
  }

  /** Rebuild a lift as another kind on its own line. It keeps its name, its number and its settings. */
  upgradeLift(id: number, type: LiftTypeId): Lift | null {
    const idx = this.lifts.findIndex((l) => l.id === id);
    const old = this.lifts[idx];
    if (!old || old.type === type) return null;
    const { plan, addons } = this.planUpgrade(old, type);
    if (plan.issues.length) return null;
    this.lifts.splice(idx, 1);
    const lift = this.addLift(plan, { name: old.name, addons, mode: old.mode, summer: !onSnow(type) && (onSnow(old.type) || old.summer), pace: old.pace, paceNow: old.paceNow, shut: old.sections.map((s) => s.shut), id: old.id });
    // it keeps its place in the list, and undoing brings the old one back
    this.lifts.pop();
    this.lifts.splice(idx, 0, lift);
    const act = this.history[this.history.length - 1];
    act.label = `Rebuild ${old.name}`;
    act.removedLift = old;
    this.emit({ kind: 'lifts' });
    this.emit({ kind: 'history' });
    return lift;
  }

  /**
   * One more station on a lift that already stands, where people get on and off. A click close
   * to the line puts it on the line, and the lift runs straight through; a click to one side
   * bends the line there. The work costs the station and whatever the new line costs more.
   */
  planStation(l: Lift, x: number, z: number): { plan: LiftPlan; at: number; straight: boolean; cost: number } {
    let at = 0;
    let bestD = Infinity;
    let sx = x;
    let sz = z;
    for (let i = 0; i < l.stations.length - 1; i++) {
      const a = l.stations[i];
      const b = l.stations[i + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz)));
      const d = Math.hypot(x - (a.x + dx * t), z - (a.z + dz * t));
      if (d < bestD) {
        bestD = d;
        at = i + 1;
        sx = a.x + dx * t;
        sz = a.z + dz * t;
      }
    }
    const straight = bestD <= STATION_SNAP;
    const pts = l.stations.map((p) => ({ x: p.x, z: p.z }));
    pts.splice(at, 0, straight ? { x: sx, z: sz } : { x, z });
    const plan = this.planLift(l.type, pts, true);
    const t = LIFT_TYPES[l.type];
    const cost = Math.round((Math.max(t.costStation * 0.55, plan.cost - l.cost) * STATION_WORK) / 1000) * 1000;
    return { plan, at, straight, cost };
  }

  /** Taking a mid-station out again: the line runs straight between its neighbours. Costs the work; the building is scrap. */
  planNoStation(l: Lift, k: number): { plan: LiftPlan; cost: number } {
    const pts = l.stations.map((p) => ({ x: p.x, z: p.z }));
    pts.splice(k, 1);
    const plan = this.planLift(l.type, pts, true);
    const t = LIFT_TYPES[l.type];
    return { plan, cost: Math.round((Math.max(t.costStation * 0.15, plan.cost - l.cost)) / 1000) * 1000 };
  }

  /** Put a lift back up on a new line: it keeps its name, its number, its extras and its settings. One undo brings the old line back. */
  /**
   * Which stretches of a changed line are shut, from those of the line as it stood: a stretch split
   * by a new station stays shut on both sides, two joined by taking a station out stay shut only if
   * both were, and a new leg is open.
   */
  private static carryShut(old: Lift, plan: LiftPlan): boolean[] {
    // each station of the new line: which station of the old one it is, or -1
    const was = plan.stations.map((s) => old.stations.findIndex((o) => Math.hypot(o.x - s.x, o.z - s.z) < 2));
    return plan.stations.slice(0, -1).map((_, i) => {
      let lo = -1;
      let hi = -1;
      for (let j = i; j >= 0 && lo < 0; j--) lo = was[j];
      for (let j = i + 1; j < was.length && hi < 0; j++) hi = was[j];
      if (lo < 0 || hi < 0 || hi <= lo) return false;
      for (let k = lo; k < hi; k++) if (!old.sections[k]?.shut) return false;
      return true;
    });
  }

  private reline(old: Lift, plan: LiftPlan, label: string): Lift | null {
    const idx = this.lifts.indexOf(old);
    if (idx < 0 || plan.issues.length) return null;
    this.lifts.splice(idx, 1);
    const lift = this.addLift(plan, { name: old.name, addons: old.addons.slice(), mode: old.mode, summer: old.summer, pace: old.pace, paceNow: old.paceNow, shut: Resort.carryShut(old, plan), id: old.id });
    this.lifts.pop();
    this.lifts.splice(idx, 0, lift);
    const act = this.history[this.history.length - 1];
    act.label = label;
    act.removedLift = old;
    this.emit({ kind: 'lifts' });
    this.emit({ kind: 'history' });
    return lift;
  }

  /**
   * A new leg on a standing lift: the line carries on from its top station (or back from its valley
   * station, whichever the point is nearer) to a new end, and the old end becomes a mid-station.
   */
  planLeg(l: Lift, x: number, z: number): { plan: LiftPlan; end: 'top' | 'base'; cost: number } {
    const top = l.stations[l.stations.length - 1];
    const base = l.stations[0];
    const end = Math.hypot(x - top.x, z - top.z) <= Math.hypot(x - base.x, z - base.z) ? 'top' : 'base';
    const pts = l.stations.map((p) => ({ x: p.x, z: p.z }));
    if (end === 'top') pts.push({ x, z });
    else pts.unshift({ x, z });
    const plan = this.planLift(l.type, pts, true);
    const t = LIFT_TYPES[l.type];
    const from = end === 'top' ? top : base;
    if (Math.hypot(x - from.x, z - from.z) < 120) plan.issues.push('A new leg needs 120 m at least from the station it carries on from');
    const cost = Math.round((Math.max(t.costStation * 0.55, plan.cost - l.cost) * STATION_WORK) / 1000) * 1000;
    return { plan, end, cost };
  }

  addLeg(id: number, x: number, z: number): Lift | null {
    const old = this.lifts.find((l) => l.id === id);
    return old ? this.reline(old, this.planLeg(old, x, z).plan, `New leg on ${old.name}`) : null;
  }

  addStation(id: number, x: number, z: number): Lift | null {
    const old = this.lifts.find((l) => l.id === id);
    return old ? this.reline(old, this.planStation(old, x, z).plan, `Mid-station on ${old.name}`) : null;
  }

  removeStation(id: number, k: number): Lift | null {
    const old = this.lifts.find((l) => l.id === id);
    if (!old || k <= 0 || k >= old.stations.length - 1) return null;
    return this.reline(old, this.planNoStation(old, k).plan, `Mid-station off ${old.name}`);
  }

  removeLift(id: number, record = true): void {
    const idx = this.lifts.findIndex((l) => l.id === id);
    if (idx < 0) return;
    const lift = this.lifts[idx];
    this.lifts.splice(idx, 1);
    this.emit({ kind: 'lifts' });
    if (record) this.push({ label: `Remove ${lift.name}`, hIdx: [], hOld: [], cIdx: [], removedLift: lift });
  }

  /** How far a point on the map is from the line of a lift, metres. */
  lineDistance(l: Lift, x: number, z: number): number {
    let best = Infinity;
    for (let i = 0; i < l.stations.length - 1; i++) {
      const a = l.stations[i];
      const b = l.stations[i + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const f = clamp(((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz), 0, 1);
      best = Math.min(best, Math.hypot(x - (a.x + dx * f), z - (a.z + dz * f)));
    }
    return best;
  }

  /** The lift whose line or stations are under a point on the map, if any. */
  liftAt(x: number, z: number): Lift | null {
    let best: Lift | null = null;
    let bestD = Infinity;
    for (const l of this.lifts) {
      const m = l.stations.length;
      for (let i = 0; i < m - 1; i++) {
        const a = l.stations[i];
        const b = l.stations[i + 1];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const f = clamp(((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz), 0, 1);
        const d = Math.hypot(x - (a.x + dx * f), z - (a.z + dz * f));
        const near = f < 0.03 || f > 0.97 ? 30 : 13;
        if (d < near && d < bestD) {
          bestD = d;
          best = l;
        }
      }
    }
    return best;
  }

  // ───────────────────────────── huts and lodges ─────────────────────────────

  /** Where a building of this kind would stand, what would supply it, and why it may not be built there. */
  /**
   * `rot` turns it by hand (else its front looks down the hill); `moving` is the id of a building
   * that is being taken to this place, which does not stand in its own way. A `villager` builds on
   * the village's own ground, between the houses, and needs no piste at the door.
   */
  planBuilding(kind: BuildingKind, x: number, z: number, rot?: number, moving = -1, villager = false, fixed = false): BuildingPlan {
    const t = BUILDING_TYPES[kind];
    const w = this.world;
    const issues: string[] = [];
    const notes: string[] = [];
    // a bathing beach is drawn up to the water's edge, wherever on the shore it was pointed at
    // (`fixed`: it stands already, and stays where it is)
    let onShore = false;
    if (kind === 'lido') {
      const at = fixed ? null : this.shoreSpot(x, z);
      if (at) {
        x = at.x;
        z = at.z;
      }
      onShore = this.waterDir(x, z, 46) !== null;
    }
    // (and it lies just above the water, whatever the bank is like)
    const y = onShore ? w.lake.level + 0.7 : this.padHeight(x, z);
    const g = this.groundSlope(x, z);
    // the terrace looks down the hill (and a coaster's station always does: its rail goes up the hill behind it)
    let facing = kind === 'coaster' && !fixed ? Math.atan2(g.dx, g.dz) : (rot ?? Math.atan2(g.dx, g.dz));
    // a bridge left to itself faces across the deepest hollow it can span from here
    if (kind === 'bridge' && rot === undefined) {
      let deep = 0;
      for (let q = 0; q < 24; q++) {
        const a = (q / 24) * Math.PI * 2;
        const sp = bridgeSpan(w, { x, y, z, rot: a });
        if (sp.ok && sp.drop > deep) {
          deep = sp.drop;
          facing = a;
        }
      }
    }
    const plan: BuildingPlan = { kind, x, y, z, rot: facing, cost: t.cost, supply: 'helicopter', supplier: 'helicopter', runId: -1, runAt: 0, liftId: -1, station: -1, skiIn: false, view: this.scenery.viewAt(x, z), sunset: this.scenery.sunsetAt(x, z), issues, notes };
    if (!this.inBounds(x, z, 40)) issues.push('Outside the land you can build on');
    else {
      const heldBy = !villager && this.reserved ? this.reserved(x, z, t.radius) : null;
      if (heldBy) issues.push(closedWords(heldBy));
      if (this.inLake(x, z, y)) issues.push('In the lake');
      if (g.grade > 0.6) issues.push(`Too steep to build on (${Math.round(g.grade * 100)}%)`);
      // what a house may not stand on is the house itself, not the whole of its yard: walls may
      // come up to the edge of a piste, to a station's apron and to the next house
      let onPiste = false;
      let locked = false;
      this.forCircle(x, z, t.radius * BUILD_CORE, (k) => {
        if (w.pisteCover[k] > 0.5) onPiste = true;
        // (the lake's low shore is closed to building, but a beach belongs on it)
        if (onShore && this.shoreCell(k)) return;
        if (this.locked[k] === 1 || (this.locked[k] && !villager)) locked = true;
      });
      if (onPiste) issues.push('On a run: put it beside the piste, not on it');
      if (locked || this.blockedBy(x, z, t.radius * BUILD_CORE + (villager ? 5 : 0))) issues.push('Something is already built there');
      if (kind !== 'parking' && this.roadDistance(x, z) < t.radius * BUILD_CORE + 6) issues.push('On a road: put it beside the road');
      for (const b of this.buildings) if (b.id !== moving && Math.hypot(b.x - x, b.z - z) < (BUILDING_TYPES[b.kind].radius + t.radius) * 0.82 + 1) issues.push(`Too close to ${b.name}`);
      // a platform's walkway reaches out over the drop, where people stand: nothing is built into it
      for (const b of this.buildings) {
        if (b.id === moving || b.kind !== 'view') continue;
        if (WALKWAY.some((d) => Math.hypot(b.x + Math.sin(b.rot) * d - x, b.z + Math.cos(b.rot) * d - z) < t.radius * 0.82 + 3)) issues.push(`In the way of the walkway of ${b.name}`);
      }
      // clear of the rail of a coaster, and of where a zip line comes down
      for (const b of this.buildings) {
        if (b.id === moving) continue;
        if (b.kind === 'coaster') {
          const tr = this.coasterOf(b);
          const reach = t.radius * BUILD_CORE + 2.5;
          if (Math.hypot(b.x - x, b.z - z) > tr.reach + 80 + reach) continue;
          for (let i = 0; i < tr.count; i += 2) {
            if (Math.hypot(tr.line[i * 3] - x, tr.line[i * 3 + 2] - z) >= reach) continue;
            issues.push(`On the rail of ${b.name}`);
            break;
          }
        } else if (b.kind === 'zip') {
          const zl = this.zipOf(b);
          if (Math.hypot(zl.ex - x, zl.ez - z) < t.radius * BUILD_CORE + 7) issues.push(`Where the wire of ${b.name} comes down`);
          else {
            for (let q = 1; q < 24; q++) {
              const p = zipAt(zl, q / 24);
              if (Math.hypot(p[0] - x, p[2] - z) >= t.radius * 0.7 + 2 || p[1] - w.heightAt(p[0], p[2]) >= 16) continue;
              issues.push(`Under the wire of ${b.name}`);
              break;
            }
          }
        }
      }
      for (const l of this.lifts) {
        for (const pad of this.padsOf(l)) if (Math.hypot(pad.x - x, pad.z - z) < pad.rIn * 0.85 + t.radius * BUILD_CORE) issues.push(`On the station of ${l.name}`);
        // clear of the rope and what hangs from it by most of the building's half-width
        if (this.lineDistance(l, x, z) < LIFT_TYPES[l.type].lineOffset + 3 + t.radius * 0.7) issues.push(`Under the line of ${l.name}`);
      }
    }
    // the nearest run and lift station
    let runD = Infinity;
    for (const r of this.runs) {
      if (r.count < 2) continue;
      const near = Resort.nearestOn(r, x, z);
      const d = near.d - r.width / 2;
      if (d < runD) {
        runD = d;
        plan.runId = r.id;
        plan.runAt = near.i;
      }
    }
    let liftD = Infinity;
    let liftName = '';
    for (const l of this.lifts) {
      l.stations.forEach((st, k) => {
        const d = Math.hypot(st.x - x, st.z - z);
        if (d < liftD) {
          liftD = d;
          plan.liftId = l.id;
          plan.station = k;
          liftName = l.name;
        }
      });
    }
    if (runD > 75) plan.runId = -1;
    if (liftD > 200) {
      plan.liftId = -1;
      plan.station = -1;
    }
    plan.skiIn = runD <= 75 || liftD <= 150;
    const villageD = Math.hypot(x - w.village.x, z - w.village.z);
    const liftKind = plan.liftId >= 0 ? this.lifts.find((l) => l.id === plan.liftId)!.type : null;
    if (villageD < w.village.r + 700) {
      plan.supply = 'road';
      plan.supplier = 'the village road';
    } else if (liftD <= 220 && liftKind && !onSnow(liftKind)) {
      plan.supply = 'lift';
      plan.supplier = liftName;
    } else if (runD <= 110) {
      plan.supply = 'snowcat';
      plan.supplier = `snowcat at night, along ${this.runs.find((r) => r.id === plan.runId)?.name ?? 'the piste'}`;
    }
    // how far it is to the village or to the foot of a lift (the village on the mountain counts as much as one in the valley)
    let baseD = villageD - w.village.r;
    if (w.hamlet) baseD = Math.min(baseD, Math.hypot(x - w.hamlet.x, z - w.hamlet.z) - w.hamlet.r);
    for (const l of this.lifts) baseD = Math.min(baseD, Math.hypot(l.base.x - x, l.base.z - z));
    if (servesGuests(t)) {
      // (a summer trail at the door is enough to be found by, in summer)
      let byTrail = false;
      if (!plan.skiIn && !villager) for (const tr of this.trails) if (tr.count >= 2 && this.nearRect(tr.rect, x, z, 80) && Resort.nearestOn(tr, x, z).d <= 78) byTrail = true;
      if (!plan.skiIn && !villager && !byTrail) issues.push('Nobody would find it: put it beside a run, a summer trail or at a lift station');
      else if (byTrail) notes.push('Beside a summer trail only: walkers will find it, and nobody comes past in winter');
      // the view is part of what a table is worth
      if (!t.drink) {
        const byLift = liftD <= 220 && !!liftKind && !onSnow(liftKind);
        if (plan.view >= VIEW_FINE) notes.push(`A ${viewWord(plan.view)} view from the terrace: people stop here for it and pay ${Math.round(viewBonus(plan.view) * VIEW_MEAL * 100)} % more for lunch${byLift ? ', and some who do not ski ride up just to eat here' : ''}`);
        if (plan.sunset >= SUNSET_OPEN && plan.view >= 0.3) notes.push(byLift ? 'Open to the west: on clear evenings guests stay up for the sunset and ride down after it' : 'Open to the west, but nobody can stay for the sunset without a chairlift or gondola to ride down on');
        if (kind !== 'kiosk' && plan.supply !== 'road') notes.push(`Beds under the roof: ${DORM_BEDS[kind] ?? 0} walkers and ski tourers can sleep here, most of them in summer`);
      }
      if (kind === 'restaurant' && plan.supply !== 'lift' && plan.supply !== 'road') issues.push('Needs a chairlift or gondola station within 220 m to supply it');
      if (plan.supply === 'helicopter') notes.push('Only a helicopter can supply it here: everything it sells will cost a quarter more to bring up');
      else if (plan.supply === 'snowcat') notes.push('Supplied by snowcat at night: dearer than by lift');
      if (t.drink && issues.length === 0 && y > w.village.y + 250) notes.push('High on the mountain: only people who pass it on their way home will stop');
    } else if (t.role === 'beds' && kind !== 'igloo') {
      // people staying overnight must be able to reach a lift in the morning
      // by the village, at the foot of a lift, or up on the mountain where a run or a station is at the door
      if (baseD > 900 && !plan.skiIn) issues.push('Guests could not reach the lifts from here: build by the village, by a lift station or beside a run');
      else if (baseD > 900) notes.push('Up on the mountain: its guests start the day from the door');
      if (plan.view >= VIEW_FINE) notes.push(`A ${viewWord(plan.view)} view from the rooms: they fetch ${Math.round(viewBonus(plan.view) * VIEW_ROOM * 100)} % more`);
      if (plan.supply !== 'road') notes.push('Away from the road: laundry and food come up the hard way');
      if (plan.skiIn) notes.push('Ski to the door: guests will pay more to stay here');
    } else if (kind === 'rink' || kind === 'spa') {
      if (baseD > 900) issues.push('Too far from the village or a valley station: it is for the evening, after skiing');
      if (kind === 'rink' && g.grade > 0.2) issues.push(`Too steep for a sheet of ice (${Math.round(g.grade * 100)}%)`);
    } else if (kind === 'view') {
      const lift = this.lifts.find((l) => l.id === plan.liftId);
      if (!lift || onSnow(lift.type) || liftD > 200) issues.push('Needs a chairlift or gondola station within 200 m: people come up on foot');
      else if (plan.station === 0) issues.push('At the foot of the lift: it belongs at a station up the mountain');
      // (what counts is what is seen once the trees round the platform are down)
      plan.view = this.scenery.open01(x, z);
      if (plan.view < VIEW_FINE) issues.push('Not much of a view from here: the Views map (key 6) shows where there is one');
      else notes.push(`A ${viewWord(plan.view)} view: the better it is, the more come up for it`);
      if (!fixed) {
        // the walkway is where people stand: it does not run into a station or another house
        for (const d of WALKWAY) {
          const hx = x + Math.sin(plan.rot) * d;
          const hz = z + Math.cos(plan.rot) * d;
          const station = this.lifts.find((l) => l.stations.some((st) => Math.hypot(st.x - hx, st.z - hz) < 13));
          const house = this.buildings.find((b) => b.id !== moving && Math.hypot(b.x - hx, b.z - hz) < BUILDING_TYPES[b.kind].radius * 0.82 + 3);
          if (!station && !house) continue;
          issues.push(`Turn it ([ and ]) or move it: its walkway would run into ${station ? station.name : house!.name}`);
          break;
        }
      }
    } else if (kind === 'lido') {
      // on the shore: the beach looks out over the water, and the jetty has to reach it
      const dir = this.waterDir(x, z, 46);
      if (dir === null) issues.push('Too far from the water: a bathing beach belongs on the shore of the lake');
      else {
        if (rot === undefined) plan.rot = dir;
        // turned by hand: the jetty still has to stand in the lake
        const jx = x + Math.sin(plan.rot) * 13;
        const jz = z + Math.cos(plan.rot) * 13;
        if (!fixed && w.heightAt(jx, jz) > w.lake.level - 0.05) issues.push('Turn it to face the water ([ and ]): the jetty has to stand in the lake');
      }
      if (g.grade > 0.3) issues.push(`Too steep for a beach (${Math.round(g.grade * 100)}%)`);
      if (!issues.length) notes.push('Open in summer. Fullest on warm, sunny days; the guests in your beds come whatever the day is like');
    } else if (kind === 'ropes') {
      let trees = 0;
      let cells = 0;
      if (this.forest) {
        const f = this.forest;
        this.forCircle(x, z, t.radius + 14, (k) => {
          cells++;
          if (!w.cleared[k]) trees += f[k];
        });
      }
      if (!cells || trees / cells < 0.18) issues.push('Not enough forest here: a rope course hangs between tall trees');
      if (baseD > 900 && liftD > 250) issues.push('Too far from everything: put it near the village, a car park or a lift station');
      if (g.grade > 0.35) issues.push(`Too steep to stand under the ropes (${Math.round(g.grade * 100)}%)`);
      if (!issues.length) notes.push('Open in summer: families from the beds and the car parks come for a morning');
    } else if (kind === 'coaster') {
      if (g.grade < 0.08) issues.push('Too flat: the sleds have to roll. It needs a hillside of 8% or more');
      else if (g.grade > 0.45) issues.push(`Too steep for the rail (${Math.round(g.grade * 100)}%)`);
      if (baseD > 900 && liftD > 250) issues.push('Too far from everything: put it near the village, a car park or a lift station');
      if (!issues.length) {
        // the rail goes up the hill behind the station and comes back down in bends: its whole way has to be clear
        const tr = this.coasterOf(plan);
        const hit = this.railHits(tr, x, z, t.radius, moving);
        if (hit) issues.push(`${hit}. Move it along the hill`);
        else notes.push(`The rail climbs ${Math.round(tr.reach)} m up the hill behind the station and comes back down in bends: ${Math.round(tr.length / 10) * 10} m of track`);
      }
    } else if (kind === 'zip') {
      // the wire runs out from the tower to a landing where the ground ahead lies lowest
      const zl = this.zipOf(plan);
      const drop = y - zl.landing;
      if (drop < 40) issues.push(`The ground has to fall away in front of it: ${Math.max(0, Math.round(drop))} m in the 220 m ahead here, and it needs 40. Turn it ([ and ]) or move it to an edge`);
      else {
        let hit = '';
        if (!this.inBounds(zl.ex, zl.ez, 40)) hit = 'The wire would come down outside the land you can build on';
        else if (this.inLake(zl.ex, zl.ez, zl.landing)) hit = 'The wire would come down in the lake';
        else {
          const on = this.runAt(zl.ex, zl.ez);
          if (on) hit = `The wire would come down on ${on.name}`;
          for (const o of this.buildings) if (!hit && o.id !== moving && Math.hypot(o.x - zl.ex, o.z - zl.ez) < BUILDING_TYPES[o.kind].radius * 0.85 + 6) hit = `The wire would come down on ${o.name}`;
          if (!hit && this.blockedBy(zl.ex, zl.ez, 6)) hit = 'The wire would come down among the houses';
          if (!hit && this.roadDistance(zl.ex, zl.ez) < 10) hit = 'The wire would come down on the valley road';
          // over a piste it has to hang high: people ski under it in winter
          for (let q = 1; q < 24 && !hit; q++) {
            const p = zipAt(zl, q / 24);
            const under = this.runAt(p[0], p[2]);
            if (under && p[1] - w.heightAt(p[0], p[2]) < 8) hit = `The wire would hang too low over ${under.name} (${Math.max(0, Math.round(p[1] - w.heightAt(p[0], p[2])))} m, and skiers need 8)`;
          }
          for (const l of this.lifts) {
            if (hit) break;
            // (well clear of a lift's rope all the way, and further still where people land)
            for (let q = 1; q <= 24; q++) {
              const p = zipAt(zl, q / 24);
              if (this.lineDistance(l, p[0], p[2]) >= LIFT_TYPES[l.type].lineOffset + (q === 24 ? 20 : 12)) continue;
              hit = `The wire would run into the line of ${l.name}`;
              break;
            }
          }
          for (const o of this.buildings) {
            if (hit || o.id === moving || o.kind !== 'coaster') continue;
            const tr = this.coasterOf(o);
            for (let i = 0; i < tr.count; i += 2) {
              if (Math.hypot(tr.line[i * 3] - zl.ex, tr.line[i * 3 + 2] - zl.ez) >= 9) continue;
              hit = `The wire would come down on the rail of ${o.name}`;
              break;
            }
            if (!hit && this.wireOverRail(zl, tr) < WIRE_OVER_RAIL) hit = `The wire would hang too low over the rail of ${o.name}`;
          }
        }
        if (hit) issues.push(`${hit}. Turn it ([ and ]) or move it`);
      }
      if (baseD > 900 && liftD > 300) issues.push('Too far from everything: put it near the village, a car park or a lift station');
      if (!issues.length) notes.push(`The wire runs ${Math.round(zl.length / 5) * 5} m out to a landing ${Math.round(zl.ay - zl.ey)} m lower`);
    } else if (kind === 'ferrata') {
      // the rock it goes up: somewhere close by the ground has to stand nearly on end, and go on doing so for a while
      const route = ferrataRoute(w, { x, y, z, rot: plan.rot });
      const wall = route.wall;
      if (wall < 0.8) issues.push(`No rock face within 110 m: the steepest ground near here is ${Math.round(wall * 100)}%, and an iron way needs a wall of 80% or more. The Slope map (key 1) shows the black ground`);
      else if (route.rise < FERRATA_MIN_RISE) issues.push(`The rock here rises only ${Math.round(route.rise)} m: a route needs a face of ${FERRATA_MIN_RISE} m or more`);
      let near = baseD <= 900 || liftD <= 400;
      if (!near) for (const r of [...this.runs, ...this.trails]) if (r.count >= 2 && this.nearRect(r.rect, x, z, 130) && Resort.nearestOn(r, x, z).d <= 120) near = true;
      if (!near) issues.push('Nobody could get to it: put it within reach of a lift station, a run or a summer trail');
      if (!issues.length) notes.push(`The route shown goes ${Math.round(route.rise)} m up the rock on ${Math.round(route.length / 5) * 5} m of wire and iron steps`);
    } else if (kind === 'launch') {
      const lift = this.lifts.find((l) => l.id === plan.liftId);
      if (!lift || onSnow(lift.type) || liftD > 300) issues.push('Needs a chairlift or gondola station within 300 m: pilots and passengers come up with the wing on their backs');
      else if (plan.station === 0) issues.push('At the foot of the lift: a launch belongs high on the mountain');
      const drop = y - w.heightAt(x + Math.sin(plan.rot) * 150, z + Math.cos(plan.rot) * 150);
      if (y < w.village.y + 250) issues.push(`Not high enough: ${Math.max(0, Math.round(y - w.village.y))} m above the village, and a flight needs 250`);
      else if (drop < 30) issues.push('The ground has to fall away in front of the ramp: turn it ([ and ]) to face down the slope, or move it to an edge');
      plan.view = this.scenery.open01(x, z);
      if (!issues.length) notes.push('Passengers fly on fine days when its lift runs, most of them in summer. The wings are seen from all over the valley');
    } else if (kind === 'parking') {
      const had = this.buildings.find((b) => b.kind === 'parking' && b.id !== moving);
      if (this.roadDistance(x, z, moving) < t.radius * 0.75) issues.push('On the road itself: put it beside the road');
      // a lot on a slope is terraced: cut into the hill behind and held up by a wall in front, at the price of the earth moved
      if (g.grade > PARKING_STEEPEST) issues.push(`Too steep even for a terraced car park (${Math.round(g.grade * 100)}%): ${Math.round(PARKING_STEEPEST * 100)}% at most`);
      let terrace = 0;
      if (!issues.length && !fixed && g.grade > 0.14) {
        let vol = 0;
        this.forCircle(x, z, t.radius + 12, (k, d) => {
          vol += Math.abs(lerp(w.heights[k], y, 1 - smoothstep(t.radius + 1, t.radius + 12, d)) - w.heights[k]) * this.cell * this.cell;
        });
        // (what a lot on ground of 14 % takes was always in the price)
        terrace = Math.round((Math.max(0, vol - PARKING_EARTH_FREE) * EARTH_COST * 2) / 500) * 500;
        if (terrace > 0) notes.push(`The lot is terraced into a slope of ${Math.round(g.grade * 100)}%: ${Math.round(vol / 100) * 100} m³ of earth and a wall to hold it, € ${Math.round(terrace / 1000)} k of the price`);
      }
      // the road in: laid from the valley road (from the village street where the mountain has no road) by the
      // cheapest way the ground allows, and paid for by the metre. (`fixed`: it stands, and so does its road)
      if (!issues.length && !fixed) {
        const drive = this.driveTo(x, z, moving);
        if (!drive) issues.push(`No road can be laid to here: the ground between this place and ${w.road.length >= 4 ? 'the valley road' : 'the village'} is too steep or built over, or it is too far (a road in can be 3 km long)`);
        else {
          plan.drive = drive;
          const more = driveCharge(drive);
          plan.cost = t.cost + more + terrace;
          notes.push(`The road in: ${driveWords(drive)}. ${more ? `It is € ${Math.round(more / 1000)} k of the price` : 'It is within the price'}`);
        }
      }
      if (!issues.length) {
        // where the village is up on the mountain, the first car park is where the resort begins; any other is room for more cars
        if (w.arrival === 'carpark' && !had) notes.push(moving >= 0 ? 'The resort will begin here: visitors arrive and leave by this car park' : 'The resort will begin here: visitors arrive and leave by this car park. A lift from beside it, and a run that comes back down to it, make a resort');
        else {
          // a way in of its own: what it leads to is what stands within a walk of it
          const near = this.lifts.filter((l) => l.stations.some((st, k) => k < l.stations.length - 1 && Math.hypot(st.x - x, st.z - z) <= GATE_WALK)).map((l) => l.name);
          const stroll = Math.hypot(x - w.village.x, z - w.village.z) <= GATE_STROLL + w.village.r;
          const line = this.transport.buses > 0 && this.roadNear(x, z) !== null;
          notes.push(`A way in of its own, with room for the cars of ${PARKING_MORE} day visitors: whoever parks here starts and ends the day here`);
          if (near.length) notes.push(`A walk from ${near.slice(0, 2).join(' and ')}. A run has to bring people back down to within about 100 m`);
          else if (stroll) notes.push(`A walk from ${had && w.arrival === 'carpark' ? had.name : 'the village'}: people who park here go on from there`);
          else if (line) notes.push('No lift within 330 m: people who park here take the ski bus to where the lifts are. A lift from beside it would make this a second beginning');
          else notes.push('No lift within 330 m and no ski bus: nobody would park here until one or the other is there');
        }
      }
    } else if (kind === 'patrol') {
      if (!plan.skiIn) issues.push('The patrol has to be able to ski out: put it beside a run or at a lift station');
      else {
        const far = this.slowestRescue({ x, y, z });
        const now = this.slowestRescue();
        if (now.run) notes.push(far.minutes < now.minutes - 0.5 ? `Help would reach every run within ${Math.round(far.minutes)} minutes (now ${Math.round(now.minutes)}, at the far end of ${now.run.name})` : `It would not shorten the longest wait, ${Math.round(now.minutes)} minutes at the far end of ${now.run.name}`);
      }
    } else if (kind === 'garage') {
      if (runD > 160) issues.push('The snowcats have to get onto a piste: put it within 160 m of a run');
      else {
        const saved = this.groomTravel() - this.groomTravel({ x, z });
        notes.push(saved > 0.2 ? `Saves the snowcats about ${saved.toFixed(1)} hectares of driving a night` : 'The runs here are close enough to a depot already: it would save no driving');
      }
    } else if (kind === 'workshop') {
      if (baseD > 650 && liftD > 220) issues.push('Put it in the village, by a valley station, or at a lift station');
      if (this.buildings.some((b) => b.kind === 'workshop')) notes.push('There is a workshop already: a second one saves nothing more');
    } else if (kind === 'tickets') {
      const foot = this.lifts.some((l) => Math.hypot(l.base.x - x, l.base.z - z) <= BASE_NEAR);
      const way = this.waysIn().find((p) => Math.hypot(p.x - x, p.z - z) <= BASE_NEAR + (p.id < 0 && w.arrival === 'village' ? w.village.r : 30));
      if (!foot && !way) issues.push(`Put it where people start the day: within ${BASE_NEAR} m of the foot of a lift, a car park or the village`);
      else notes.push(`About one in six of those who start the day here take a locker at € 4${this.nearOpen('tickets', x, z, 2 * BASE_NEAR) && moving < 0 ? '. There is a ticket hall here already: a second one adds nothing' : ''}`);
    } else if (kind === 'kinder') {
      if (g.grade > 0.14) issues.push(`Too steep for a children's area (${Math.round(g.grade * 100)}%): it wants a nearly level meadow`);
      const foot = this.lifts.some((l) => Math.hypot(l.base.x - x, l.base.z - z) <= 2 * BASE_NEAR);
      if (!foot && baseD > 500) issues.push('Too far from where families arrive: put it by the village, a car park or the foot of a lift');
      if (!issues.length) notes.push(this.lifts.some((l) => l.type === 'carpet' && Math.hypot(l.base.x - x, l.base.z - z) <= BASE_NEAR) ? 'A conveyor lift starts beside it: about a sixth more beginners will come' : `A tenth more beginners will come. With a conveyor lift starting within ${BASE_NEAR} m, a sixth more`);
    } else if (kind === 'meeting') {
      const foot = this.lifts.some((l) => l.stations.some((st) => Math.hypot(st.x - x, st.z - z) <= BASE_NEAR));
      if (!foot && baseD > 300) issues.push(`Put it where classes can set off: within ${BASE_NEAR} m of a lift station, or in the village`);
      else notes.push('The ski school sells thirteen lessons where it sold ten, while it is open');
    } else if (kind === 'reservoir') {
      if (g.grade > 0.16) issues.push(`Too steep for a pond (${Math.round(g.grade * 100)}%): it wants a level shelf or a hollow`);
      const guns = this.runs.filter((r) => r.cannons).length;
      if (!issues.length) notes.push(guns ? `${guns} run${guns === 1 ? ' has' : 's have'} cannons: their snow will cost two fifths less and come a quarter faster. In summer it is a bathing pond` : 'No run has cannons yet: it will earn its keep once they do. In summer it is a bathing pond');
      if (this.buildings.some((b) => b.kind === 'reservoir' && b.id !== moving)) notes.push('There is a reservoir already: a second one saves nothing more');
    } else if (kind === 'depot') {
      if (g.grade > 0.25) issues.push(`Too steep for the heap (${Math.round(g.grade * 100)}%)`);
      const cover = this.depotCover(x, z);
      if (!cover.length) issues.push(`No run within ${DEPOT_REACH} m: the snow has to be spread from here`);
      else for (const c of cover) notes.push(c.whole ? `Its snow covers all of ${c.run.name} (${Math.round(c.run.length)} m)` : `Its snow covers ${Math.round((c.to - c.from) / 10) * 10} m of ${c.run.name}: the rest needs snow of its own before the run opens`);
    } else if (kind === 'staff') {
      if (baseD > 900) issues.push('Too far from the village or a valley station: the staff have to get to work');
      else notes.push(this.buildings.some((b) => b.kind === 'staff' && b.id !== moving) ? 'There is a staff house already: a second one saves nothing more' : `Every wage in the resort falls by ${Math.round((1 - STAFF_HOUSE) * 100)} %`);
    } else if (kind === 'supply') {
      const lift = this.lifts.find((l) => l.id === plan.liftId);
      if (plan.supply !== 'road') issues.push('It has to stand by the valley road: lorries unload here');
      else if (!lift || onSnow(lift.type) || liftD > 250 || plan.station !== 0) issues.push('Put it at the foot of a chairlift or gondola, within 250 m: the goods go up from here');
      else notes.push(this.buildings.some((b) => b.kind === 'supply' && b.id !== moving) ? 'There is a supply depot already: a second one saves nothing more' : 'Goods go up in full loads: by lift for half the cost, by snowcat for two thirds, by helicopter for three quarters');
    } else if (kind === 'bridge') {
      const span = this.bridgeOf({ x, y, z, rot: plan.rot });
      if (!span.ok) issues.push(span.drop >= BRIDGE_DROP * 1.5 ? 'A hollow, but not one a deck can hang over from here: too shallow for its width, or the far side does not come back up level. Move along the edge, or turn it ([ and ]) to face straight across' : `No hollow to span from here: the ground has to fall away at least ${BRIDGE_DROP} m under the deck, more under a long one, and come back up within ${BRIDGE_REACH} m. Turn it ([ and ]) to face across a gully`);
      else {
        if (!this.inBounds(span.ex, span.ez, 30)) issues.push('The far end would stand outside your land');
        if (this.blockedBy(span.ex, span.ez, 5) || this.buildings.some((b) => b.id !== moving && Math.hypot(b.x - span.ex, b.z - span.ez) < BUILDING_TYPES[b.kind].radius + 4)) issues.push('Something stands where the far end would be anchored');
        for (const l of this.lifts) {
          let hit = false;
          for (let q = 0; q <= 16 && !hit; q++) {
            const p = bridgeAt(span, q / 16);
            if (this.lineDistance(l, p[0], p[2]) < LIFT_TYPES[l.type].lineOffset + 7) hit = true;
          }
          if (hit) {
            issues.push(`The bridge would cross the line of ${l.name}`);
            break;
          }
        }
      }
      let near = baseD <= 900 || (liftD <= 400 && !!liftKind && !onSnow(liftKind));
      if (!near) for (const r of [...this.runs, ...this.trails]) if (r.count >= 2 && this.nearRect(r.rect, x, z, 130) && Resort.nearestOn(r, x, z).d <= 120) near = true;
      if (!near) issues.push('Nobody could get to it: put it within reach of a chairlift or gondola station, a run or a summer trail');
      if (!issues.length) notes.push(`The bridge shown is ${Math.round(span.length)} m long and hangs ${Math.round(span.drop)} m over the ground at its deepest. The deeper the drop, the more come for it`);
    } else if (kind === 'chapel') {
      plan.view = this.scenery.open01(x, z);
      if (plan.view < VIEW_FINE) issues.push('A chapel belongs where the view is wide: the Views map (key 6) shows where');
      let near = liftD <= 500 && !!liftKind && !onSnow(liftKind);
      if (!near) for (const r of [...this.runs, ...this.trails]) if (r.count >= 2 && this.nearRect(r.rect, x, z, 130) && Resort.nearestOn(r, x, z).d <= 120) near = true;
      if (!near) issues.push('Nobody could get to it: put it within reach of a chairlift or gondola station, a run or a summer trail');
      if (!issues.length) notes.push(`A ${viewWord(plan.view)} view. It takes no money: walkers come for it in summer, and it fills your beds a little`);
    } else if (kind === 'igloo') {
      if (y < w.village.y + 200) issues.push(`Not high enough: ${Math.max(0, Math.round(y - w.village.y))} m above the village, and igloos want 200 to last the winter`);
      if (!plan.skiIn) issues.push('Guests arrive on skis: put it beside a run or at a lift station');
      if (g.grade > 0.35) issues.push(`Too steep to build in snow (${Math.round(g.grade * 100)}%)`);
      if (!issues.length) notes.push('Open in winter while the snow lies deep enough. A thaw takes it; it is built again when the cold and the snow are back');
    } else if (kind === 'blast') {
      if (baseD > 650 && liftD > 220) issues.push('Put it in the village, by a valley station, or at a lift station: the team rides up with its charges');
      else {
        const av = this.avalanches;
        if (av.stale) av.refresh(this);
        const all = av.paths.filter((p) => p.minSize <= 4);
        const here = all.filter((p) => Math.hypot(p.x - x, p.z - z) <= BLAST_REACH);
        const had = all.filter((p) => this.buildings.some((b) => b.kind === 'blast' && Math.hypot(p.x - b.x, p.z - b.z) <= BLAST_REACH));
        if (!all.length) notes.push('No avalanche path reaches a run, a lift or a house of yours yet: the team would have nothing to shoot');
        else if (!here.length) notes.push(`None of the ${all.length} avalanche paths over your resort starts within ${(BLAST_REACH / 1000).toFixed(1)} km of here`);
        else notes.push(`${here.length} of the ${all.length} avalanche paths over your resort ${here.length === 1 ? 'starts' : 'start'} within its reach${had.length ? ` (${had.length} already covered by another post)` : ''}; the team shoots up to ${BLAST_SHOTS} a round`);
      }
    }
    // not for the houses that are built to deal with them
    if (kind !== 'blast' && kind !== 'patrol') {
      const under = this.avalanches.pathsAt(x, z, t.radius);
      if (under.length) notes.push(`Stands in the avalanche path ${under[0].name}: a big slide would wreck it`);
    }
    return plan;
  }

  // ── the resort's own crews ──

  /** Where the ski patrol sets out from: the village, and every rescue station that is open. */
  private rescueBases(extra?: { x: number; y: number; z: number }): { x: number; y: number; z: number; name: string; station: boolean }[] {
    const v = this.world.village;
    const out = [{ x: v.x, y: v.y, z: v.z, name: 'the village', station: false }];
    for (const b of this.buildings) if (b.kind === 'patrol' && b.open) out.push({ x: b.x, y: b.y, z: b.z, name: b.name, station: true });
    if (extra) out.push({ ...extra, name: 'here', station: true });
    return out;
  }

  /**
   * Minutes until the ski patrol reaches someone hurt at this place, and where they come from.
   * From above they ski down; from below they come up by snowmobile, slower the more there is to climb.
   */
  rescueTime(x: number, z: number, extra?: { x: number; y: number; z: number }): { minutes: number; from: string; station: boolean } {
    const y = this.world.heightAt(x, z);
    let best = { minutes: Infinity, from: '', station: false };
    for (const b of this.rescueBases(extra)) {
      const minutes = 4 + Math.hypot(b.x - x, b.z - z) / (b.y > y ? 420 : 240) + Math.max(0, y - b.y) / 45;
      if (minutes < best.minutes) best = { minutes, from: b.name, station: b.station };
    }
    return best;
  }

  /** The place on any run that waits longest for the patrol, as things stand or with a station at `extra`. */
  slowestRescue(extra?: { x: number; y: number; z: number }): { minutes: number; run: Run | null } {
    let worst = { minutes: 0, run: null as Run | null };
    for (const r of this.runs) {
      for (let i = 0; i < r.count; i += 8) {
        const m = this.rescueTime(r.line[i * 3], r.line[i * 3 + 2], extra).minutes;
        if (m > worst.minutes) worst = { minutes: m, run: r };
      }
    }
    return worst;
  }

  /** How long the patrol takes to the place on this run it reaches last, minutes. */
  rescueOn(r: Run): { minutes: number; from: string } {
    let worst = { minutes: 0, from: '' };
    for (let i = 0; i < r.count; i += 8) {
      const t = this.rescueTime(r.line[i * 3], r.line[i * 3 + 2]);
      if (t.minutes > worst.minutes) worst = t;
    }
    return worst;
  }

  /**
   * How much longer a run takes to groom for the drive to it: 1 beside a depot (the village or a
   * snowcat garage), rising to more than double four kilometres away.
   */
  groomFactor(r: Run, extra?: { x: number; z: number }, without = -1): number {
    if (r.count < 1) return 1;
    const m = Math.floor(r.count / 2);
    const x = r.line[m * 3];
    const z = r.line[m * 3 + 2];
    const v = this.world.village;
    let d = Math.max(0, Math.hypot(v.x - x, v.z - z) - v.r);
    for (const b of this.buildings) if (b.kind === 'garage' && b.open && b.id !== without) d = Math.min(d, Math.hypot(b.x - x, b.z - z));
    if (extra) d = Math.min(d, Math.hypot(extra.x - x, extra.z - z));
    return 1 + clamp((d - DEPOT_NEAR) / 2500, 0, 1.2);
  }

  /** Hectares of a night's grooming that go on driving to the runs, as things stand, with a garage at `extra`, or without the garage `without`. */
  groomTravel(extra?: { x: number; z: number }, without = -1): number {
    let ha = 0;
    for (const r of this.runs) if (r.groom) ha += ((r.length * r.width) / 10_000) * (this.groomFactor(r, extra, without) - 1);
    return ha;
  }

  /** True when a lift workshop is open: the lifts cost less to keep up. */
  get hasWorkshop(): boolean {
    return this.buildings.some((b) => b.kind === 'workshop' && b.open);
  }

  private hasOpen(kind: BuildingKind): boolean {
    return this.buildings.some((b) => b.kind === kind && b.open && !b.owner);
  }
  /** The resort's own open building of a kind, if it has one: what it saves is put against its name. */
  firstOpen(kind: BuildingKind): Building | undefined {
    return this.buildings.find((b) => b.kind === kind && b.open && !b.owner);
  }
  /** What a supply depot takes off the cost of bringing goods to a building, as a share of sales. */
  supplySaved(b: { supply: Supply }): number {
    return SUPPLY_COST[b.supply] - this.supplyCost(b);
  }
  /** A reservoir feeds the cannons; a staff house keeps the crews; a supply depot sends goods up in full loads. One of each is enough. */
  get hasReservoir(): boolean {
    return this.hasOpen('reservoir');
  }
  /** What wages come to: less where the staff can live in the resort. */
  get wageFactor(): number {
    return this.hasOpen('staff') ? STAFF_HOUSE : 1;
  }
  /** What bringing goods to a building adds to the cost of what it sells, as a share of sales. */
  supplyCost(b: { supply: Supply }): number {
    return SUPPLY_COST[b.supply] * (this.hasOpen('supply') ? (DEPOT_SUPPLY[b.supply] ?? 1) : 1);
  }
  /** Day visitors' cars that find room in the garages of the hotels. */
  garagePlaces(): number {
    let n = 0;
    for (const b of this.buildings) if (b.open && hasExtra(b, 'carpark')) n += GARAGE_PLACES[b.kind] ?? 0;
    return n;
  }
  /** A building of this kind stands open within a short walk of this place. */
  nearOpen(kind: BuildingKind, x: number, z: number, reach = BASE_NEAR): Building | null {
    for (const b of this.buildings) if (b.kind === kind && b.open && !b.owner && Math.hypot(b.x - x, b.z - z) <= reach) return b;
    return null;
  }
  /** A children's area with a conveyor lift beside it: where a family's skiing begins. */
  kinderWithCarpet(b: Building): boolean {
    return this.lifts.some((l) => l.type === 'carpet' && Math.hypot(l.base.x - b.x, l.base.z - b.z) <= BASE_NEAR);
  }

  /** The span of a suspension bridge standing (or to stand) here. */
  bridgeOf(b: { x: number; y: number; z: number; rot: number }): BridgeSpan {
    const key = `b:${b.x}:${b.y}:${b.z}:${b.rot}`;
    let s = this.rideCache.get(key) as BridgeSpan | undefined;
    if (!s) {
      if (this.rideCache.size > 48) this.rideCache.clear();
      s = bridgeSpan(this.world, b);
      this.rideCache.set(key, s);
    }
    return s;
  }

  /**
   * More visitors for what is laid out on the runs and built for them at the lifts. The same thing
   * a second time brings half as much again and a third time nothing; no class grows by more than a quarter.
   */
  boosts(): Boosts {
    const sk: [number, number, number, number] = [0, 0, 0, 0];
    let walkers = 0;
    const seen = new Map<string, number>();
    const share = (key: string): number => {
      const n = seen.get(key) ?? 0;
      seen.set(key, n + 1);
      return n === 0 ? 1 : n === 1 ? 0.5 : 0;
    };
    for (const r of this.runs) {
      if (!r.feature || r.closed) continue;
      const f = RUN_FEATURES[r.feature];
      const k = share(r.feature);
      for (let c = 0; c < 4; c++) sk[c] += f.skiers[c] * k;
    }
    for (const b of this.buildings) {
      if (!b.open || b.owner) continue;
      if (b.kind === 'kinder') {
        const k = share('kinder');
        sk[0] += (this.kinderWithCarpet(b) ? 0.16 : 0.1) * k;
        sk[1] += 0.03 * k;
      } else if (b.kind === 'bridge') walkers += 0.08 * share('bridge');
      else if (b.kind === 'chapel') walkers += 0.04 * share('chapel');
    }
    return { skiers: [Math.min(BOOST_CAP, sk[0]), Math.min(BOOST_CAP, sk[1]), Math.min(BOOST_CAP, sk[2]), Math.min(BOOST_CAP, sk[3])], walkers: Math.min(BOOST_CAP, walkers) };
  }

  /** Add something to a standing building, or take it away. */
  setBuildingExtra(id: number, x: ExtraId, on: boolean): void {
    const b = this.buildings.find((o) => o.id === id);
    if (!b || !EXTRAS[x].kinds.includes(b.kind)) return;
    const had = hasExtra(b, x);
    if (had === on) return;
    b.extras = on ? [...(b.extras ?? []), x] : (b.extras ?? []).filter((o) => o !== x);
    this.emit({ kind: 'buildings' });
    this.emit({ kind: 'history' });
  }

  /** An igloo village taken by the thaw, or built again. */
  setMelted(id: number, melted: boolean): void {
    const b = this.buildings.find((o) => o.id === id);
    if (!b || !!b.melted === melted) return;
    if (melted) b.melted = true;
    else delete b.melted;
    this.emit({ kind: 'buildings' });
  }

  /** Refit a hut for trays, or back for waiters. */
  setBuildingService(id: number, service: Service): void {
    const b = this.buildings.find((o) => o.id === id);
    if (!b) return;
    if (service === 'self') b.service = 'self';
    else delete b.service;
    this.emit({ kind: 'buildings' });
    this.emit({ kind: 'history' });
  }

  /** Why this cannot be laid out on that run, or '' where it can. */
  featureIssue(r: Run, f: RunFeatureId): string {
    const t = RUN_FEATURES[f];
    if (r.trail) return 'Not on a summer trail';
    if (!t.grades.includes(r.cls)) return `${t.name}: for a ${t.grades.map((c) => DIFFICULTIES[c]).join(' or ')} run, and this one is ${DIFFICULTIES[r.cls]}`;
    if (r.length < t.minLength) return `${t.name}: the run has to be ${t.minLength} m long, and this one is ${Math.round(r.length)} m`;
    if (f === 'park' && r.width < 28) return 'A snow park needs a run at least 28 m wide: the kickers take one side of it';
    if (f === 'sled') {
      // people ride up once more after the lifts stop for skiers: a chair or a cabin from near its foot to near its top
      const top = { x: r.line[0], z: r.line[2] };
      const foot = { x: r.line[(r.count - 1) * 3], z: r.line[(r.count - 1) * 3 + 2] };
      const lift = this.lifts.some((l) => !onSnow(l.type) && Math.hypot(l.top.x - top.x, l.top.z - top.z) < 220 && Math.hypot(l.base.x - foot.x, l.base.z - foot.z) < 320);
      if (!lift) return 'An evening toboggan run needs a chairlift or gondola from its foot to its top: people ride up with the sledge';
    }
    return '';
  }

  /** Give a lift another name: a sponsor's, or its own back. */
  renameLift(id: number, name: string): void {
    const l = this.lifts.find((x) => x.id === id);
    if (!l || l.name === name) return;
    l.name = name;
    this.emit({ kind: 'status' });
  }

  /** Lay something out on a run, or clear it away (null). */
  setRunFeature(id: number, f: RunFeatureId | null): void {
    const r = this.runs.find((x) => x.id === id);
    if (!r) return;
    if (f) r.feature = f;
    else delete r.feature;
    this.emit({ kind: 'runs' });
    this.emit({ kind: 'history' });
  }

  addBuilding(plan: BuildingPlan, opts: { name?: string; record?: boolean; apply?: boolean; id?: number; owner?: 'village'; family?: string; site?: number } = {}): Building {
    const t = BUILDING_TYPES[plan.kind];
    const w = this.world;
    const act: Action = { label: '', hIdx: [], hOld: [], cIdx: [] };
    const pool = OTHER_NAMES[plan.kind] ?? (plan.kind === 'kiosk' ? KIOSK_NAMES : plan.kind === 'restaurant' ? RESTAURANT_NAMES : t.role === 'food' ? HUT_NAMES : LODGE_NAMES);
    const name = opts.name ?? this.freeName(pool, this.buildings.map((b) => b.name));
    let touched: Rect | null = null;
    if (opts.apply !== false) {
      // the footings of its neighbours stay as they are
      this.guardPads();
      touched = this.forCircle(plan.x, plan.z, t.radius + 12, (k, d) => {
        // (a beach makes the shore level, which nothing else may touch, and leaves the lake as it is)
        if (plan.kind === 'lido' ? this.pads[k] || (this.locked[k] && !this.shoreCell(k)) || w.heights[k] < w.lake.level : this.locked[k] || this.pads[k]) return;
        const nh = lerp(w.heights[k], plan.y, 1 - smoothstep(t.radius + 1, t.radius + 12, d));
        if (Math.abs(nh - w.heights[k]) < 0.02) return;
        act.hIdx.push(k);
        act.hOld.push(w.heights[k]);
        w.heights[k] = nh;
      });
    }
    // (a viewing platform reaches out beyond its footing, and wants its view)
    const cleared = this.forCircle(plan.x, plan.z, t.radius + (plan.kind === 'view' ? 16 : 5), (k) => {
      if (!w.cleared[k]) {
        w.cleared[k] = 1;
        act.cIdx.push(k);
      }
    });
    // the trees on the way of a coaster's rail come down, and those a zip line's riders would brush
    let felled: Rect = cleared;
    const fell = (line: Float32Array, count: number, reach: number): void => {
      if (count < 1) return;
      for (const k of this.footprint(line, count, reach)) {
        if (!w.cleared[k]) {
          w.cleared[k] = 1;
          act.cIdx.push(k);
        }
      }
      const r = this.runRect(line, count, reach * 2 + 16);
      felled = { i0: Math.min(felled.i0, r.i0), j0: Math.min(felled.j0, r.j0), i1: Math.max(felled.i1, r.i1), j1: Math.max(felled.j1, r.j1) };
    };
    if (plan.kind === 'coaster') {
      const tr = this.coasterOf(plan);
      fell(tr.line, tr.count, 5);
    } else if (plan.kind === 'zip') {
      const zl = this.zipOf(plan);
      const low: number[] = [];
      for (let q = 0; q <= 40; q++) {
        const p = zipAt(zl, q / 40);
        if (p[1] - w.heightAt(p[0], p[2]) < 22) low.push(p[0], p[1], p[2]);
      }
      fell(Float32Array.from(low), low.length / 3, 6.5);
    } else if (plan.kind === 'bridge') {
      // and those that would stand up through a bridge's deck, or shut in the view from it
      const sp = this.bridgeOf(plan);
      const low: number[] = [];
      for (let q = 0; q <= 60; q++) {
        const p = bridgeAt(sp, q / 60);
        if (p[1] - w.heightAt(p[0], p[2]) < 26) low.push(p[0], p[1], p[2]);
      }
      fell(Float32Array.from(low), low.length / 3, 6);
    }
    // and the trees in the way of the road in to a car park
    if (plan.drive) {
      const line = plan.drive.line;
      for (let q = 0; q + 1 < line.length; q += 2) {
        const r = this.forCircle(line[q], line[q + 1], 8, (k) => {
          if (!w.cleared[k]) {
            w.cleared[k] = 1;
            act.cIdx.push(k);
          }
        });
        felled = { i0: Math.min(felled.i0, r.i0), j0: Math.min(felled.j0, r.j0), i1: Math.max(felled.i1, r.i1), j1: Math.max(felled.j1, r.j1) };
      }
    }
    const b: Building = { ...plan, id: this.takeId(opts.id), name, open: true, price: 1 };
    if (opts.owner) {
      b.owner = opts.owner;
      b.family = opts.family;
      b.site = opts.site ?? 0;
      if (b.site > 0) b.open = false;
    }
    this.buildings.push(b);
    if (touched && act.hIdx.length) {
      this.emit({ kind: 'heights', rect: touched });
      this.refreshDependents(touched);
    }
    this.emit({ kind: 'layers', rect: felled });
    this.emit({ kind: 'buildings' });
    if (opts.record !== false) {
      act.label = `Build ${name}`;
      act.addedBuilding = b;
      this.push(act);
    }
    return b;
  }

  /** What it costs to take a building of this kind somewhere else. */
  moveCost(kind: BuildingKind): number {
    return Math.max(2000, Math.round((BUILDING_TYPES[kind].cost * MOVE_SHARE) / 1000) * 1000);
  }

  /** Take a building to another place: the same house, with its name and its settings, on a new footing. */
  moveBuilding(id: number, plan: BuildingPlan): Building | null {
    const old = this.buildings.find((b) => b.id === id);
    if (!old || plan.issues.length || plan.kind !== old.kind) return null;
    this.removeBuilding(id, false);
    const b = this.addBuilding(plan, { name: old.name, id: old.id });
    b.open = old.open;
    b.price = old.price;
    if (old.extras) b.extras = [...old.extras];
    if (old.service) b.service = old.service;
    // one step to undo: the new place goes, the old one comes back
    const act = this.history[this.history.length - 1];
    act.label = `Move ${b.name}`;
    act.removedBuilding = old;
    this.emit({ kind: 'buildings' });
    this.emit({ kind: 'history' });
    return b;
  }

  removeBuilding(id: number, record = true): void {
    const idx = this.buildings.findIndex((b) => b.id === id);
    if (idx < 0) return;
    const b = this.buildings[idx];
    this.buildings.splice(idx, 1);
    this.emit({ kind: 'buildings' });
    if (record) this.push({ label: `Remove ${b.name}`, hIdx: [], hOld: [], cIdx: [], removedBuilding: b });
  }

  buildingAt(x: number, z: number): Building | null {
    for (const b of this.buildings) if (Math.hypot(b.x - x, b.z - z) < BUILDING_TYPES[b.kind].radius + 2) return b;
    return null;
  }

  setBuilding(id: number, change: { open?: boolean; price?: number }): void {
    const b = this.buildings.find((x) => x.id === id);
    if (!b) return;
    if (change.open !== undefined) b.open = change.open;
    if (change.price !== undefined) b.price = clamp(Math.round(change.price), 0, 2);
    this.emit({ kind: 'buildings' });
    this.emit({ kind: 'history' });
  }

  /** Runs and lifts moved: work out again what each building stands beside and how it is supplied. */
  private relinkBuildings(): void {
    for (const b of this.buildings) {
      const p = this.planBuilding(b.kind, b.x, b.z, b.rot, -1, false, true);
      b.runId = p.runId;
      b.runAt = p.runAt;
      b.liftId = p.liftId;
      b.station = p.station;
      b.skiIn = p.skiIn;
      b.view = p.view;
      b.sunset = p.sunset;
      b.supply = p.supply;
      b.supplier = p.supplier;
    }
  }

  // ── running the lifts ──

  /** The wind that stops this lift, with what is fitted to it. */
  windLimit(l: Lift): number {
    return windLimitOf(LIFT_TYPES[l.type], l.addons);
  }

  /** Share of a season this lift would stand still for wind. */
  windShutOf(l: Lift): number {
    return this.wind.shutShare(this.windLimit(l), l.exposure);
  }

  /** Bring a lift's state in line with its switch and the wind on it. Returns true if it changed. */
  private settle(l: Lift): boolean {
    const before = l.status;
    const limit = this.windLimit(l);
    if (!runsInParts(l)) {
      if (l.mode === 'closed') l.status = 'closed';
      else if (l.mode === 'open') l.status = 'running';
      // on automatic it stands by on a day when it has nobody to carry, and rests on a day that is not one of its own
      else if (l.idle || l.resting) l.status = 'closed';
      // automatic: stop at the limit, start again once it has dropped well below
      else if (l.status === 'wind') l.status = l.windNow < limit - 8 ? 'running' : 'wind';
      else l.status = l.windNow >= limit ? 'wind' : 'running';
      for (const s of l.sections) s.status = l.status;
      return l.status !== before;
    }
    // a lift that runs in parts: each stretch by its own switch and its own wind
    let changed = false;
    const off = l.mode === 'closed' || ((l.idle || !!l.resting) && l.mode === 'auto');
    let running = 0;
    let wind = 0;
    for (const s of l.sections) {
      const was = s.status;
      if (off || s.shut) s.status = 'closed';
      else if (l.mode === 'open') s.status = 'running';
      else if (s.status === 'wind') s.status = s.windNow < limit - 8 ? 'running' : 'wind';
      else s.status = s.windNow >= limit ? 'wind' : 'running';
      if (s.status !== was) changed = true;
      if (s.status === 'running') running++;
      else if (s.status === 'wind') wind++;
    }
    l.status = running ? 'running' : wind ? 'wind' : 'closed';
    return changed || l.status !== before;
  }

  /** Work out a lift's stretches from its stations: where each lies on the line and how much wind reaches it. */
  private fitSections(l: Lift, shut?: boolean[]): void {
    const out: LiftSection[] = [];
    let at = 0;
    for (let i = 0; i < l.stations.length - 1; i++) {
      const a = l.stations[i];
      const b = l.stations[i + 1];
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      const exposure = this.wind.alongLine([a, b]);
      out.push({ from: at, to: at + len, exposure, windNow: this.generalWind * exposure, shut: !!shut?.[i] && runsInParts(l), status: l.status });
      at += len;
    }
    l.sections = out;
  }

  /** Bring a lift's figures in line with the pace it runs at. */
  private fitPace(l: Lift): void {
    const t = LIFT_TYPES[l.type];
    l.capacity = liftCapacity(t, l.paceNow);
    l.rideTime = l.length / ropeSpeed(t, l.paceNow);
  }

  /** Tell the lifts how hard it is blowing: `general` is the gust speed on open mid-mountain ground, km/h. */
  setWind(general: number): void {
    this.generalWind = general;
    let changed = false;
    for (const l of this.lifts) {
      l.windNow = general * l.exposure;
      for (const s of l.sections) s.windNow = general * s.exposure;
      if (this.settle(l)) changed = true;
    }
    if (changed) this.emit({ kind: 'status' });
  }

  /** Shut one stretch of a lift that runs in parts, or open it again. */
  setSectionShut(id: number, k: number, shut: boolean): void {
    const l = this.lifts.find((x) => x.id === id);
    const s = l?.sections[k];
    if (!l || !s || !runsInParts(l) || s.shut === shut) return;
    s.shut = shut;
    // opened again it starts from the wind as it is now
    if (!shut) s.status = 'running';
    this.settle(l);
    this.emit({ kind: 'status' });
    this.emit({ kind: 'history' });
  }

  /**
   * Which lifts have nobody to carry today: nothing they lead to is open for anyone they take.
   * `needed` holds the ids of those that have. A lift on automatic stands by while it is not
   * needed; one the owner has switched on runs regardless.
   */
  setNeeded(needed: Set<number>): void {
    let changed = false;
    for (const l of this.lifts) {
      const idle = !needed.has(l.id);
      if (l.idle === idle) continue;
      l.idle = idle;
      if (!idle && !l.resting && l.status === 'closed' && l.mode !== 'closed') l.status = 'running';
      if (!idle && !l.resting) for (const s of l.sections) if (s.status === 'closed' && !s.shut) s.status = 'running';
      this.settle(l);
      changed = true;
    }
    if (changed) this.emit({ kind: 'status' });
  }

  /** Whether a lift on automatic runs every day, or only at weekends and in holiday weeks. */
  setLiftDays(id: number, days: 'all' | 'busy'): void {
    const l = this.lifts.find((x) => x.id === id);
    if (!l || (l.days === 'busy') === (days === 'busy')) return;
    if (days === 'busy') l.days = 'busy';
    else delete l.days;
    this.rest();
    this.emit({ kind: 'status' });
    this.emit({ kind: 'history' });
  }
  /** What kind of day it is: the lifts that run on busy days only rest on the others. */
  setBusyDay(busy: boolean): void {
    this.busyDay = busy;
    if (this.rest()) this.emit({ kind: 'status' });
  }
  private rest(): boolean {
    let changed = false;
    for (const l of this.lifts) {
      const resting = l.days === 'busy' && !this.busyDay;
      if (!!l.resting === resting) continue;
      l.resting = resting;
      if (!resting && !l.idle && l.status === 'closed' && l.mode !== 'closed') l.status = 'running';
      if (!resting && !l.idle) for (const s of l.sections) if (s.status === 'closed' && !s.shut) s.status = 'running';
      this.settle(l);
      changed = true;
    }
    return changed;
  }

  /**
   * Which huts and bars somebody could get to today. `known` are those with a door on the
   * network; of them, the ones not in `reached` are marked: where the owner's rule says so they
   * stand shut, and nobody is paid to mind them.
   */
  setReached(reached: Set<number>, known: Set<number>): void {
    for (const b of this.buildings) {
      const idle = known.has(b.id) && !reached.has(b.id);
      if (idle) b.idle = true;
      else {
        delete b.idle;
        b.reached = true;
      }
    }
  }

  /** How much snow lies where a run's cannons stand, at the thinnest place: natural and made together, cm. */
  gunDepth(r: Run, depthAt: (x: number, z: number) => number): number {
    let least = Infinity;
    for (let i = 0; i < r.count; i++) if (this.gunned(r, i)) least = Math.min(least, this.runDepth(r, i, depthAt));
    return least;
  }

  /** How hard a lift is run: full, half, a third, or 'auto' to let the queue decide. */
  setLiftPace(id: number, pace: LiftPace | 'auto'): void {
    const l = this.lifts.find((x) => x.id === id);
    if (!l || onSnow(l.type) || l.pace === pace) return;
    l.pace = pace;
    if (pace !== 'auto' && pace !== l.paceNow) {
      l.paceNow = pace;
      this.fitPace(l);
      this.emit({ kind: 'lifts', pace: true });
    } else this.emit({ kind: 'status' });
    this.emit({ kind: 'history' });
  }

  /**
   * Does its queue set this lift's pace now? Where its card is set so; and, unless the
   * standing rule says otherwise, every chairlift and gondola on a day when nothing is skied: the
   * few who come on foot or with a bike need a third of its chairs, and a crowd gets them all.
   */
  byQueue(l: Lift): boolean {
    return !onSnow(l.type) && (l.pace === 'auto' || (this.rules.quiet === 'queue' && !this.skiing));
  }

  /** A lift whose queue sets its pace goes up or down a step. Not the owner's act: nothing to undo, nothing to pay. */
  stepPace(id: number, to: LiftPace): void {
    const l = this.lifts.find((x) => x.id === id);
    if (!l || !this.byQueue(l) || l.paceNow === to) return;
    l.paceNow = to;
    this.fitPace(l);
    this.emit({ kind: 'lifts', pace: true });
  }

  /** A lift with a pace of its own goes back to it once the queue no longer decides (a day with skiing after one without, or the rule changed). */
  holdPace(): void {
    let changed = false;
    for (const l of this.lifts) {
      if (l.pace === 'auto' || l.paceNow === l.pace || this.byQueue(l)) continue;
      l.paceNow = l.pace;
      this.fitPace(l);
      changed = true;
    }
    if (changed) this.emit({ kind: 'lifts', pace: true });
  }

  /** Keep a chairlift or gondola running for walkers in summer, or not. */
  setLiftSummer(id: number, on: boolean): void {
    const l = this.lifts.find((x) => x.id === id);
    if (!l || onSnow(l.type) || l.summer === on) return;
    l.summer = on;
    this.emit({ kind: 'uses' });
    this.emit({ kind: 'history' });
  }

  /** Who decides when a lift runs: the wind rule, or the owner's own switch. */
  setLiftMode(id: number, mode: LiftMode): void {
    const l = this.lifts.find((x) => x.id === id);
    if (!l || l.mode === mode) return;
    l.mode = mode;
    delete l.back;
    // back on automatic it starts from the wind as it is now
    if (mode === 'auto') l.status = 'running';
    this.settle(l);
    this.emit({ kind: 'status' });
    this.emit({ kind: 'history' });
  }

  /** What fitting an extra to this lift costs: every chair or cabin on the line gets one. */
  addonCost(l: LiftPlan, a: AddonId): number {
    const t = LIFT_TYPES[l.type];
    return Math.round((Math.max(2, Math.floor((l.length * 2) / t.spacing)) * ADDONS[a].costPerCarrier) / 1000) * 1000;
  }

  /** Fit or take off an extra. Returns false if this lift cannot take it. */
  setLiftAddon(id: number, a: AddonId, on: boolean): boolean {
    const l = this.lifts.find((x) => x.id === id);
    if (!l || !LIFT_TYPES[l.type].addons.includes(a)) return false;
    if (l.addons.includes(a) === on) return true;
    l.addons = on ? [...l.addons, a] : l.addons.filter((x) => x !== a);
    l.windNow = this.generalWind * l.exposure;
    this.settle(l);
    this.emit({ kind: 'lifts' });
    this.emit({ kind: 'history' });
    return true;
  }

  // ───────────────────────────── landscaping ─────────────────────────────

  beginStroke(label: string): void {
    this.guardPads();
    this.stroke = { label, old: new Map(), rect: null, cleared: [] };
  }

  /**
   * One touch of a landscaping brush.
   * @param amount metres to raise or lower at the centre; for smooth and level, how far to go (0..1)
   * @param levelTo target height for the level brush
   */
  brush(kind: BrushKind, x: number, z: number, radius: number, amount: number, levelTo = 0): void {
    const st = this.stroke;
    if (!st) return;
    const { n, world } = this;
    const h = world.heights;
    const base = world.baseHeights;
    let avg: Map<number, number> | null = null;
    if (kind === 'smooth') {
      // read every neighbourhood before writing any cell
      const m = new Map<number, number>();
      avg = m;
      this.forCircle(x, z, radius, (k) => {
        const i = k % n;
        const j = (k / n) | 0;
        if (i < 1 || j < 1 || i > n - 2 || j > n - 2) return;
        m.set(k, (h[k] * 2 + h[k - 1] + h[k + 1] + h[k - n] + h[k + n] + (h[k - n - 1] + h[k - n + 1] + h[k + n - 1] + h[k + n + 1]) * 0.5) / 8);
      });
    }
    let any = false;
    const rect = this.forCircle(x, z, radius, (k, d) => {
      if (this.locked[k] || this.pads[k]) return;
      const wgt = 1 - smoothstep(0.3, 1, d / radius);
      let nh = h[k];
      if (kind === 'raise') nh += amount * wgt;
      else if (kind === 'lower') nh -= amount * wgt;
      else if (kind === 'level') nh = lerp(nh, levelTo, Math.min(1, amount * wgt));
      else {
        const a = avg!.get(k);
        if (a === undefined) return;
        nh = lerp(nh, a, Math.min(1, amount * wgt));
      }
      nh = clamp(nh, base[k] - 45, base[k] + 45);
      if (Math.abs(nh - h[k]) < 1e-4) return;
      if (!st.old.has(k)) st.old.set(k, h[k]);
      h[k] = nh;
      any = true;
    });
    if (!any) return;
    st.rect = Resort.grow(st.rect, rect);
    this.emit({ kind: 'heights', rect });
  }

  /** Cubic metres of earth the open stroke has moved so far. */
  strokeVolume(): number {
    const st = this.stroke;
    if (!st) return 0;
    let v = 0;
    for (const [k, old] of st.old) v += Math.abs(this.world.heights[k] - old);
    return v * this.cell * this.cell;
  }

  /** Close a stroke: trees on reworked ground go, runs and lifts there are measured again. */
  endStroke(): void {
    const st = this.stroke;
    this.stroke = null;
    if (!st || !st.rect || st.old.size === 0) return;
    const act: Action = { label: st.label, hIdx: [], hOld: [], cIdx: [] };
    for (const [k, old] of st.old) {
      act.hIdx.push(k);
      act.hOld.push(old);
    }
    this.finishEarthworks(act, st.rect);
  }

  /** Shared ending for anything that moved earth: fell trees on it, re-measure, record. */
  private finishEarthworks(act: Action, rect: Rect): void {
    const w = this.world;
    let any = false;
    for (let c = 0; c < act.hIdx.length; c++) {
      const k = act.hIdx[c];
      if (Math.abs(w.heights[k] - act.hOld[c]) > 0.45 && !w.cleared[k]) {
        w.cleared[k] = 1;
        act.cIdx.push(k);
        any = true;
      }
    }
    if (any) this.emit({ kind: 'layers', rect });
    this.refreshDependents(rect);
    this.push(act);
  }

  /**
   * Plan an even ramp between two points: the tool for cutting a bench or a road across a
   * slope. Returns what it would move without changing anything.
   */
  planGrade(a: { x: number; z: number }, b: { x: number; z: number }, halfWidth: number): GradePlan {
    const { n, cell, half, world } = this;
    const h = world.heights;
    const ha = world.heightAt(a.x, a.z);
    const hb = world.heightAt(b.x, b.z);
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len2 = dx * dx + dz * dz || 1;
    const shoulder = 14;
    const reach = halfWidth + shoulder;
    const r = this.rectAround(a.x, a.z, b.x, b.z, reach);
    const plan: GradePlan = { a, b, halfWidth, cells: [], target: [], cut: 0, fill: 0, length: Math.sqrt(len2), grade: Math.abs(ha - hb) / Math.sqrt(len2), cost: 0, issues: [] };
    let lockedHit = false;
    this.guardPads();
    for (let j = r.j0; j <= r.j1; j++) {
      for (let i = r.i0; i <= r.i1; i++) {
        const x = i * cell - half;
        const z = j * cell - half;
        const f = clamp(((x - a.x) * dx + (z - a.z) * dz) / len2, 0, 1);
        const d = Math.hypot(x - (a.x + dx * f), z - (a.z + dz * f));
        if (d >= reach) continue;
        const k = j * n + i;
        if (this.locked[k] || this.pads[k]) {
          if (d < halfWidth) lockedHit = true;
          continue;
        }
        const wgt = 1 - smoothstep(halfWidth, reach, d);
        const nh = clamp(lerp(h[k], lerp(ha, hb, f), wgt), world.baseHeights[k] - 45, world.baseHeights[k] + 45);
        const dh = nh - h[k];
        if (Math.abs(dh) < 0.03) continue;
        plan.cells.push(k);
        plan.target.push(nh);
        if (dh > 0) plan.fill += dh * cell * cell;
        else plan.cut -= dh * cell * cell;
      }
    }
    plan.cost = Math.round(((plan.cut + plan.fill) * EARTH_COST) / 100) * 100;
    if (plan.length < 24) plan.issues.push('Too short');
    if (lockedHit) plan.issues.push('Crosses ground that cannot be reshaped');
    if (!plan.cells.length && !plan.issues.length) plan.issues.push('Nothing to move here');
    return plan;
  }

  applyGrade(plan: GradePlan): void {
    const { n, world } = this;
    const act: Action = { label: 'Grade a ramp', hIdx: [], hOld: [], cIdx: [] };
    let rect: Rect | null = null;
    for (let c = 0; c < plan.cells.length; c++) {
      const k = plan.cells[c];
      act.hIdx.push(k);
      act.hOld.push(world.heights[k]);
      world.heights[k] = plan.target[c];
      const i = k % n;
      const j = (k / n) | 0;
      rect = Resort.grow(rect, { i0: i, j0: j, i1: i, j1: j });
    }
    if (!rect) return;
    this.emit({ kind: 'heights', rect });
    this.finishEarthworks(act, rect);
  }

  /** After the ground moved: re-measure the runs and re-plan the towers of the lifts on it. */
  private refreshDependents(rect: Rect, skipRun = -1, skipLift = -1): void {
    let runs = false;
    let lifts = false;
    for (const run of this.runs) {
      if (run.id === skipRun || !Resort.hits(run.rect, rect)) continue;
      const cls = run.cls;
      Object.assign(run, this.planRun(run.points, run.width, true));
      if (run.cls !== cls) this.restamp(run.rect);
      runs = true;
    }
    for (const lift of this.lifts) {
      if (lift.id === skipLift || !Resort.hits(lift.rect, rect)) continue;
      Object.assign(lift, this.planLift(lift.type, lift.stations, true));
      this.fitSections(lift, lift.sections.map((s) => s.shut));
      this.fitPace(lift);
      lifts = true;
    }
    if (runs) this.emit({ kind: 'runs' });
    if (lifts) this.emit({ kind: 'lifts' });
  }

  // ───────────────────────────── history and saving ─────────────────────────────

  private push(act: Action): void {
    this.history.push(act);
    if (this.history.length > 60) this.history.shift();
    this.emit({ kind: 'history' });
  }

  undo(): string | null {
    const act = this.history.pop();
    if (!act) return null;
    const { n, world } = this;
    let rect: Rect | null = null;
    let layers: Rect | null = null;
    if (act.reworked) {
      act.reworked.run.smooth = act.reworked.smooth;
      act.reworked.run.bench = act.reworked.bench;
    }
    if (act.addedRun) {
      this.runs = this.runs.filter((r) => r !== act.addedRun);
      layers = Resort.grow(layers, act.addedRun.rect);
    }
    if (act.removedRun) {
      this.runs.push(act.removedRun);
      layers = Resort.grow(layers, act.removedRun.rect);
    }
    if (act.addedTrail) this.trails = this.trails.filter((r) => r !== act.addedTrail);
    if (act.removedTrail) this.trails.push(act.removedTrail);
    // something rebuilt or moved goes back where it stood in the list
    const liftAt = act.addedLift && act.removedLift ? this.lifts.indexOf(act.addedLift) : -1;
    if (act.addedLift) this.lifts = this.lifts.filter((l) => l !== act.addedLift);
    if (act.removedLift) this.lifts.splice(liftAt >= 0 ? liftAt : this.lifts.length, 0, act.removedLift);
    const houseAt = act.addedBuilding && act.removedBuilding ? this.buildings.indexOf(act.addedBuilding) : -1;
    if (act.addedBuilding) this.buildings = this.buildings.filter((b) => b !== act.addedBuilding);
    if (act.removedBuilding) this.buildings.splice(houseAt >= 0 ? houseAt : this.buildings.length, 0, act.removedBuilding);
    this.undoneMoney = act.money ?? 0;
    this.undoneStamp = act.stamp ?? 0;
    this.undoneSolid = !!(act.addedLift || act.addedBuilding);
    // last change first: a cell moved twice by one action ends at the height it started from
    for (let c = act.hIdx.length - 1; c >= 0; c--) {
      const k = act.hIdx[c];
      world.heights[k] = act.hOld[c];
      rect = Resort.grow(rect, { i0: k % n, j0: (k / n) | 0, i1: k % n, j1: (k / n) | 0 });
    }
    for (const k of act.cIdx) {
      world.cleared[k] = 0;
      layers = Resort.grow(layers, { i0: k % n, j0: (k / n) | 0, i1: k % n, j1: (k / n) | 0 });
    }
    if (rect) {
      this.emit({ kind: 'heights', rect });
      this.refreshDependents(rect);
    }
    if (layers) this.restamp(layers);
    this.emit({ kind: 'runs' });
    this.emit({ kind: 'lifts' });
    if (act.addedBuilding || act.removedBuilding) this.emit({ kind: 'buildings' });
    this.emit({ kind: 'history' });
    return act.label;
  }

  /** Note what the action just recorded cost, so that undoing it returns the money. */
  tagMoney(amount: number, stamp = 0): void {
    const act = this.history[this.history.length - 1];
    if (!act) return;
    act.money = (act.money ?? 0) + amount;
    act.stamp = stamp;
  }

  setRunGroom(id: number, on: boolean, at = 1): void {
    const r = this.runs.find((x) => x.id === id);
    if (!r || (r.groom === on && (!on || r.groomAt === at))) return;
    const was = r.groom;
    r.groom = on;
    if (on) r.groomAt = at;
    // an ungroomed run loses its corduroy
    if (was !== on) this.restamp(r.rect);
    this.emit({ kind: 'history' });
  }

  /** Shut a run by hand, or open it again. */
  setRunClosed(id: number, closed: boolean): void {
    const r = this.pathById(id);
    if (!r || r.closed === closed) return;
    r.closed = closed;
    delete r.back;
    this.emit({ kind: 'runs' });
    this.emit({ kind: 'history' });
  }

  /** What snow cannons along this run would cost: along all of it, or along a stretch of so many metres. */
  cannonCost(r: RunPlan, metres = r.length): number {
    return Math.max(1000, Math.round((metres * CANNON_COST_PER_M) / 1000) * 1000);
  }

  /** What floodlights along this run would cost. */
  lightCost(r: RunPlan): number {
    return Math.max(1000, Math.round((r.length * LIGHT_COST_PER_M) / 1000) * 1000);
  }

  /** Put floodlights along a run or take them away, or switch them on and off for the evenings. */
  setRunLights(id: number, change: { fitted?: boolean; on?: boolean }): void {
    const r = this.runs.find((x) => x.id === id);
    if (!r) return;
    if (change.fitted !== undefined) r.lights = change.fitted;
    if (change.on !== undefined) r.lightsOn = change.on;
    this.emit({ kind: 'runs' });
    this.emit({ kind: 'history' });
  }

  /** Metres of run that are floodlit in the evening: of the runs skied today. */
  get litLength(): number {
    return this.runs.reduce((a, r) => a + (r.lights && r.lightsOn && r.use === 'ski' && !r.closed ? r.length : 0), 0);
  }

  /** The meadow the generator chose for the way in, before any car park moved it. */
  private homeSite: { x: number; y: number; z: number } | null = null;

  /** Can visitors get to the resort at all: is there a village in the valley, or a car park by the road? */
  get hasArrival(): boolean {
    return this.world.arrival === 'village' || this.buildings.some((b) => b.kind === 'parking' && b.open);
  }

  /**
   * On a mountain without a valley village, the place visitors arrive at is the car park: move
   * the world's marker for it there (or back to the meadow, when there is no car park).
   */
  private syncArrival(): void {
    const w = this.world;
    if (w.arrival !== 'carpark') return;
    if (!this.homeSite) this.homeSite = { x: w.village.x, y: w.village.y, z: w.village.z };
    const park = this.buildings.find((b) => b.kind === 'parking');
    const at = park ? { x: park.x, y: park.y, z: park.z } : this.homeSite;
    w.village.x = at.x;
    w.village.y = at.y;
    w.village.z = at.z;
  }

  /** Change how visitors get here. The ski bus changes where people can go, so the network is drawn again. */
  setTransport(t: Partial<Transport>): void {
    const was = this.transport.buses;
    Object.assign(this.transport, t);
    this.transport.buses = Math.max(0, Math.min(BUS_MOST, Math.round(this.transport.buses)));
    this.transport.fee = Math.max(0, Math.min(PARKING_FEES.length - 1, Math.round(this.transport.fee)));
    if (this.transport.buses !== was) this.emit({ kind: 'buildings' });
    this.emit({ kind: 'history' });
  }

  private roadAlong: Float32Array | null = null;

  /** The point of the valley road nearest a place: how far off it is, and how far along the road. Null where the map has no road. */
  roadNear(x: number, z: number): { d: number; s: number; x: number; z: number } | null {
    const r = this.world.road;
    const n = r.length / 2;
    if (n < 2) return null;
    if (!this.roadAlong) {
      const at = new Float32Array(n);
      for (let i = 1; i < n; i++) at[i] = at[i - 1] + Math.hypot(r[i * 2] - r[i * 2 - 2], r[i * 2 + 1] - r[i * 2 - 1]);
      this.roadAlong = at;
    }
    const at = this.roadAlong;
    let best = { d: Infinity, s: 0, x: 0, z: 0 };
    for (let i = 0; i < n - 1; i++) {
      const ax = r[i * 2];
      const az = r[i * 2 + 1];
      const dx = r[i * 2 + 2] - ax;
      const dz = r[i * 2 + 3] - az;
      const len2 = dx * dx + dz * dz || 1;
      const f = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2));
      const px = ax + dx * f;
      const pz = az + dz * f;
      const d = Math.hypot(x - px, z - pz);
      if (d < best.d) best = { d, s: at[i] + (at[i + 1] - at[i]) * f, x: px, z: pz };
    }
    return best;
  }

  /**
   * The places visitors arrive at and leave from. The first is the village (or, on a mountain whose
   * village is up high, the first car park); every other open car park is a way in of its own.
   */
  waysIn(): WayIn[] {
    const w = this.world;
    const out: WayIn[] = [];
    const stop = (x: number, z: number, reach: number) => {
      const near = this.roadNear(x, z);
      return near && near.d <= reach ? { s: near.s, sx: near.x, sz: near.z, turnIn: 0 } : { s: NaN, sx: x, sz: z, turnIn: 0 };
    };
    const first = w.arrival === 'carpark' ? (this.buildings.find((b) => b.kind === 'parking') ?? null) : null;
    out.push({
      id: -1,
      building: first,
      name: first ? first.name : 'The village',
      x: w.village.x,
      z: w.village.z,
      places: (w.arrival === 'carpark' ? (first && first.open ? PARKING_MAIN : 0) : PARKING_MAIN) + this.garagePlaces(),
      ...stop(w.village.x, w.village.z, w.village.r + 420),
    });
    for (const b of this.buildings) {
      if (b.kind !== 'parking' || !b.open || b === first) continue;
      // the ski bus turns in at the road to a car park that stands off the valley road, drives up to the lot and comes back:
      // its stop is at the lot, and a call there takes that much longer
      const line = b.drive && b.drive.length > 200 ? b.drive.line : null;
      const turn = line ? stop(line[0], line[1], 60) : null;
      if (line && turn && isFinite(turn.s)) out.push({ id: b.id, building: b, name: b.name, x: b.x, z: b.z, places: PARKING_MORE, s: turn.s, sx: line[line.length - 2], sz: line[line.length - 1], turnIn: b.drive!.length });
      else out.push({ id: b.id, building: b, name: b.name, x: b.x, z: b.z, places: PARKING_MORE, ...stop(b.x, b.z, 200) });
    }
    return out;
  }

  /** The ski bus's line as things stand: null with no bus, or with fewer than two stops on the road. */
  busLine(ways: WayIn[] = this.waysIn()): BusLine | null {
    const buses = this.transport.buses;
    if (buses <= 0) return null;
    const B = TRANSPORT.bus;
    const stops = ways.map((p, way) => ({ way, s: p.s, x: p.sx, z: p.sz, more: (2 * p.turnIn) / B.speed })).filter((p) => isFinite(p.s));
    if (stops.length < 2) return null;
    stops.sort((a, b) => a.s - b.s);
    const length = stops[stops.length - 1].s - stops[0].s;
    // (two car parks up the same road in share a turning: the line is as long as its turnings, then)
    if (length < 60 && !stops.some((p) => p.more > 0)) return null;
    // a round calls twice at every stop but the two at its ends
    let round = (2 * length) / B.speed + B.dwell * (2 * stops.length - 2);
    stops.forEach((p, i) => (round += p.more * (i === 0 || i === stops.length - 1 ? 1 : 2)));
    // a bus passes each stop once each way in a round: about half a round's wait with one bus
    return { stops, buses, length, round, wait: round / (2 * buses) };
  }

  /** No tree stands in the valley road: the strip it runs in was felled when it was built. */
  private clearRoad(): void {
    const w = this.world;
    const road = w.road;
    const way = roadwayOf(w);
    let rect: Rect | null = null;
    for (let q = 0; q < road.length; q += 2) {
      const r = this.forCircle(road[q], road[q + 1], ROAD_HALF + 7 + (way ? Math.max(way.wide[0][q / 2], way.wide[1][q / 2]) : 0), (k) => {
        w.cleared[k] = 1;
      });
      rect = rect ? { i0: Math.min(rect.i0, r.i0), j0: Math.min(rect.j0, r.j0), i1: Math.max(rect.i1, r.i1), j1: Math.max(rect.j1, r.j1) } : r;
    }
    if (rect) this.emit({ kind: 'layers', rect });
  }

  /**
   * Where the ground is built over: the road, the drive in to a car park, the car parks and the
   * floors of houses. No grass grows there. Kept as a ramp that falls away over one cell beyond
   * the edge, so that the edge can be found between grid points.
   */
  /** which paths the paved layer was last stamped for */
  private pavedFor = '';
  private pathsKey(): string {
    return [...this.trails.map((t) => `t${t.id}:${t.count}:${Math.round(t.line[0])},${Math.round(t.line[2])}`), ...this.runs.filter((r) => r.summerUse === 'bike' || r.summerUse === 'both').map((r) => `r${r.id}:${r.count}:${r.width}`)].join('|');
  }

  stampPaved(): void {
    const w = this.world;
    const n = w.grid;
    const cell = w.cell;
    const half = w.size / 2;
    const next = new Float32Array(n * n);
    const disc = (x: number, z: number, r: number): void => {
      const reach = r + cell;
      const i0 = Math.max(0, Math.floor((x - reach + half) / cell));
      const i1 = Math.min(n - 1, Math.ceil((x + reach + half) / cell));
      const j0 = Math.max(0, Math.floor((z - reach + half) / cell));
      const j1 = Math.min(n - 1, Math.ceil((z + reach + half) / cell));
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const v = 1 - (Math.hypot(i * cell - half - x, j * cell - half - z) - r) / cell;
          if (v > next[j * n + i]) next[j * n + i] = Math.min(1, v);
        }
      }
    };
    const road = w.road;
    for (let q = 0; q < road.length; q += 2) disc(road[q], road[q + 1], ROAD_HALF + 2.2);
    const way = roadwayOf(w);
    // (and the strip beside it where cars are left)
    const at = { x: 0, y: 0, z: 0, tx: 0, tz: 0 };
    for (let i = 0; way && i < way.n; i++) {
      for (const k of [0, 1] as const) {
        if (way.wide[k][i] < 0.5) continue;
        way.point(way.at[i], (k ? -1 : 1) * (ROAD_HALF + way.wide[k][i] - 2.2), at);
        disc(at.x, at.z, 4.2);
      }
    }
    // a trodden path is bare earth, and so is the line the bikes have worn down a piste
    const bare = (r: Run, off: ((s: number) => number) | null, reach: number): void => {
      for (let i = 0; i < r.count; i++) {
        const a = Math.max(0, i - 1);
        const c = Math.min(r.count - 1, i + 1);
        const tx = r.line[c * 3] - r.line[a * 3];
        const tz = r.line[c * 3 + 2] - r.line[a * 3 + 2];
        const l = Math.hypot(tx, tz) || 1;
        const j = Math.min(r.count - 1, i + 1);
        for (const f of i + 1 < r.count ? [0, 0.5] : [0]) {
          const o = off ? off((i + f) * RUN_STEP) : 0;
          disc(r.line[i * 3] + (r.line[j * 3] - r.line[i * 3]) * f - (tz / l) * o, r.line[i * 3 + 2] + (r.line[j * 3 + 2] - r.line[i * 3 + 2]) * f + (tx / l) * o, reach);
        }
      }
    };
    for (const t of this.trails) if (t.count >= 2) bare(t, null, 3);
    for (const r of this.runs) if (r.count >= 2 && (r.summerUse === 'bike' || r.summerUse === 'both')) bare(r, (s) => bikeLineOffset(s, r.width), 2.6);
    this.pavedFor = this.pathsKey();
    for (const b of this.buildings) {
      if (b.kind !== 'parking') {
        disc(b.x, b.z, BUILDING_TYPES[b.kind].radius * 0.8);
        if (b.kind === 'zip') {
          // and the deck where its wire comes down
          const l = this.zipOf(b);
          const d = Math.hypot(l.ex - l.ax, l.ez - l.az) || 1;
          // (the layer is coarse, a point every 8 m: the mown patch has to reach well past the boards to keep them clear)
          for (const back of [-0.5, 3, 6.5]) disc(l.ex - ((l.ex - l.ax) / d) * back, l.ez - ((l.ez - l.az) / d) * back, 6);
        }
        continue;
      }
      // the lot is a rectangle, laid along the way the car park faces
      const c = Math.cos(b.rot);
      const s = Math.sin(b.rot);
      for (let lx = -PARKING_LOT.hx + 4; lx <= PARKING_LOT.hx - 4 + 0.01; lx += (PARKING_LOT.hx - 4) / 4) {
        for (let lz = -PARKING_LOT.hz + 4; lz <= PARKING_LOT.hz - 4 + 0.01; lz += (PARKING_LOT.hz - 4) / 3) disc(b.x + lx * c + lz * s, b.z - lx * s + lz * c, 5.5);
      }
      const line = b.drive?.line;
      if (line) {
        for (let q = 0; q + 1 < line.length; q += 2) disc(line[q], line[q + 1], 5);
        // (and from where the road ends on into the lot)
        const ex = line[line.length - 2];
        const ez = line[line.length - 1];
        const d = Math.hypot(b.x - ex, b.z - ez);
        for (let q = 1; q * 5 < d; q++) disc(ex + ((b.x - ex) * q * 5) / d, ez + ((b.z - ez) * q * 5) / d, 5);
      } else {
        const at = this.roadNearest(b.x, b.z);
        if (at && at.d < 400) {
          const steps = Math.max(1, Math.ceil(at.d / 5));
          for (let q = 0; q <= steps; q++) disc(at.x + ((b.x - at.x) * q) / steps, at.z + ((b.z - at.z) * q) / steps, 5);
        }
      }
    }
    let rect: Rect | null = null;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const k = j * n + i;
        if (Math.abs(next[k] - w.paved[k]) < 0.01) continue;
        rect = rect ? { i0: Math.min(rect.i0, i), j0: Math.min(rect.j0, j), i1: Math.max(rect.i1, i), j1: Math.max(rect.j1, j) } : { i0: i, j0: j, i1: i, j1: j };
      }
    }
    w.paved.set(next);
    if (rect) this.emit({ kind: 'layers', rect });
  }

  /** The point of the valley road nearest a place, and how far it is; null where the mountain has no road. */
  roadNearest(x: number, z: number): { x: number; z: number; d: number } | null {
    const r = this.world.road;
    let best: { x: number; z: number; d: number } | null = null;
    for (let q = 0; q < r.length; q += 2) {
      const d = Math.hypot(r[q] - x, r[q + 1] - z);
      if (!best || d < best.d) best = { x: r[q], z: r[q + 1], d };
    }
    return best;
  }

  /** How far a place is from the valley road or from the road in to a car park, m; Infinity where there is neither. (`skip`: a car park whose own road does not count.) */
  roadDistance(x: number, z: number, skip = -1): number {
    const r = this.world.road;
    let best = Infinity;
    for (let q = 0; q < r.length; q += 2) {
      const d = Math.hypot(r[q] - x, r[q + 1] - z);
      if (d < best) best = d;
    }
    for (const b of this.buildings) {
      const line = b.id !== skip ? b.drive?.line : null;
      if (!line) continue;
      for (let q = 0; q < line.length; q += 2) {
        const d = Math.hypot(line[q] - x, line[q + 1] - z);
        if (d < best) best = d;
      }
    }
    return best;
  }

  private driveCache = new Map<string, DrivePlan | null>();
  private driveKey = '';
  private driveMask: Uint8Array | null = null;

  /** The road in to a car park that would stand at x,z: the cheapest that can be laid from the valley road, or null where none can. (`moving`: the car park being moved, which is not in its own way.) */
  driveTo(x: number, z: number, moving = -1): DrivePlan | null {
    const version = `${this.buildings.length}:${this.lifts.length}:${this.runs.length}:${this.history.length}:${moving}`;
    if (version !== this.driveKey) {
      this.driveKey = version;
      this.driveCache.clear();
      this.driveMask = null;
    }
    const key = `${Math.round(x / 4)}:${Math.round(z / 4)}`;
    let d = this.driveCache.get(key);
    if (d === undefined) {
      if (this.driveCache.size > 600) this.driveCache.clear();
      d = planDrive(this.world, this.driveGround(moving), x, z, BUILDING_TYPES.parking.radius);
      this.driveCache.set(key, d);
    }
    return d;
  }

  /** What a road may not be driven over: the map's edge, the lake and its shore, the village's houses, and what the resort has built. */
  private driveGround(moving: number): DriveGround {
    const w = this.world;
    let mask = this.driveMask;
    if (!mask) {
      mask = this.driveMask = new Uint8Array(this.n * this.n);
      for (let k = 0; k < mask.length; k++) if (this.locked[k] === 1) mask[k] = 1;
      const m = mask;
      const stamp = (x: number, z: number, r: number) => {
        this.forCircle(x, z, r, (k) => {
          m[k] = 1;
        });
      };
      for (const l of this.lifts) {
        for (const pad of this.padsOf(l)) stamp(pad.x, pad.z, pad.rIn + 6);
        for (const t of l.towers) stamp(t.x, t.z, 8);
      }
      for (const b of this.buildings) if (b.id !== moving) stamp(b.x, b.z, BUILDING_TYPES[b.kind].radius + 6);
    }
    return { blocked: mask, forest: this.forest, road: w.road, street: w.road.length >= 4 ? null : { x: w.village.x, z: w.village.z, r: w.village.r + 30 } };
  }

  /** Is this place up on the mountain: more than 900 m from the village and from the foot of every lift? */
  onMountain(x: number, z: number): boolean {
    const v = this.world.village;
    if (Math.hypot(x - v.x, z - v.z) - v.r <= 900) return false;
    for (const l of this.lifts) if (Math.hypot(l.base.x - x, l.base.z - z) <= 900) return false;
    return true;
  }

  /** Do the cannons reach this sample of the run? */
  gunned(r: Run, i: number): boolean {
    const at = i * RUN_STEP;
    return r.cannons && at >= r.gunFrom - RUN_STEP / 2 && at <= r.gunTo + RUN_STEP / 2;
  }

  /** Does snow spread from a depot's heap lie at this point of a run? */
  keptOn(r: Run, i: number): boolean {
    const at = i * RUN_STEP;
    return r.kept > 0 && at >= r.keptFrom - RUN_STEP / 2 && at <= r.keptTo + RUN_STEP / 2;
  }

  /**
   * What a snow depot standing at a place covers: for each run within its reach, the stretch of
   * it (metres down from the top) that lies within that reach, and whether that is all of it.
   */
  depotCover(x: number, z: number): { run: Run; from: number; to: number; whole: boolean }[] {
    const out: { run: Run; from: number; to: number; whole: boolean }[] = [];
    for (const r of this.runs) {
      if (r.count < 2 || r.trail || !this.nearRect(r.rect, x, z, DEPOT_REACH)) continue;
      let a = -1;
      let b = -1;
      for (let i = 0; i < r.count; i++) {
        if (Math.hypot(r.line[i * 3] - x, r.line[i * 3 + 2] - z) > DEPOT_REACH) continue;
        if (a < 0) a = i;
        b = i;
      }
      if (a < 0) continue;
      out.push({ run: r, from: a * RUN_STEP, to: Math.min(r.length, b * RUN_STEP), whole: a === 0 && b === r.count - 1 });
    }
    return out;
  }

  /**
   * Spread a depot's heap: `cm` on the stretch within its reach of every run round it that is not
   * kept as a path. The snow is carried out by snowcat, not blown: it lies with cannons or without.
   * Says what was covered.
   */
  spreadDepot(b: Building, cm: number): { run: Run; from: number; to: number; whole: boolean }[] {
    const cover = this.depotCover(b.x, b.z).filter((c) => c.run.rule !== 'path');
    for (const c of cover) {
      const r = c.run;
      if (r.kept > 0.5) {
        r.keptFrom = Math.min(r.keptFrom, c.from);
        r.keptTo = Math.max(r.keptTo, c.to);
      } else {
        r.keptFrom = c.from;
        r.keptTo = c.to;
      }
      r.kept = Math.max(r.kept, cm);
      this.refreshRunSnow(r, true);
    }
    b.heap = false;
    delete b.frosts;
    this.emit({ kind: 'runs' });
    return cover;
  }

  /** Square metres of run the cannons cover. */
  gunArea(r: Run): number {
    return Math.max(0, r.gunTo - r.gunFrom) * r.width;
  }

  /** The lowest ground the cannons cover, m. */
  gunLow(r: Run): number {
    let low = Infinity;
    const a = clamp(Math.round(r.gunFrom / RUN_STEP), 0, r.count - 1);
    const b = clamp(Math.round(r.gunTo / RUN_STEP), a, r.count - 1);
    for (let i = a; i <= b; i++) low = Math.min(low, r.line[i * 3 + 1]);
    return low;
  }

  /** Fit snow cannons along a run or a stretch of it (metres down from the top), or switch them on and off. */
  setRunCannons(id: number, change: { fitted?: boolean; on?: boolean; from?: number; to?: number }): void {
    const r = this.runs.find((x) => x.id === id);
    if (!r) return;
    if (change.fitted !== undefined) {
      r.cannons = change.fitted;
      if (!r.cannons) {
        r.made = 0;
        r.gunFrom = 0;
        r.gunTo = r.length;
      }
    }
    if (change.to !== undefined) {
      r.gunFrom = clamp(change.from ?? 0, 0, r.length);
      r.gunTo = clamp(change.to, r.gunFrom, r.length);
    }
    if (change.on !== undefined) r.snowOn = change.on;
    if (!r.cannons || !r.snowOn) r.making = false;
    this.restamp(r.rect);
    this.emit({ kind: 'runs' });
    this.emit({ kind: 'history' });
  }

  /** Machine snow, or snow from a depot, came or went on a run: redraw its white ribbon. */
  refreshRunSnow(r: Run, anyway = false): void {
    const white = (r.made > 5 ? 1 : 0) + (r.kept > 5 ? 2 : 0);
    if (!anyway && white === (this.whiteRuns.get(r.id) ?? 0)) return;
    if (white) this.whiteRuns.set(r.id, white);
    else this.whiteRuns.delete(r.id);
    this.restamp(r.rect);
  }

  /** Forget the undo history, e.g. after laying out the starter resort. */
  clearHistory(): void {
    this.history = [];
  }

  serialize(): SaveData {
    const w = this.world;
    const heights: number[] = [];
    for (let k = 0; k < w.heights.length; k++) {
      const cm = Math.round((w.heights[k] - w.baseHeights[k]) * 100);
      if (cm !== 0) heights.push(k, cm);
    }
    const cleared: number[] = [];
    let start = -1;
    for (let k = 0; k <= w.cleared.length; k++) {
      const on = k < w.cleared.length && w.cleared[k] === 1;
      if (on && start < 0) start = k;
      else if (!on && start >= 0) {
        cleared.push(start, k - start);
        start = -1;
      }
    }
    const r1 = (v: number) => Math.round(v * 10) / 10;
    return {
      v: 1,
      seed: w.seed,
      trails: this.trails.map((t) => ({ id: t.id, name: t.name, points: t.points.map(r1), use: t.summerUse, ...(t.track ? { track: true } : {}), ...(t.bikeFit ? { fit: true } : {}), ...(t.rule !== 'auto' ? { rule: t.rule } : {}), ...(t.use !== 'path' ? { is: t.use } : {}), ...(t.closed ? { closed: true } : {}), ...(t.back ? { back: [t.back.rule, t.back.closed ? 1 : 0] as [RunRule, number] } : {}) })),
      runs: this.runs.map((r) => ({ id: r.id, name: r.name, points: r.points.map(r1), width: r.width, ...(r.summerUse !== 'walk' ? { summer: r.summerUse } : {}), ...(r.bikeFit ? { fit: true } : {}), smooth: r.smooth, ...(r.bench ? { bench: true } : {}), groom: r.groom, ...(r.groomAt < 1 ? { groomAt: r.groomAt } : {}), ...(r.closed ? { closed: true } : {}), ...(r.rule !== 'auto' ? { rule: r.rule } : {}), ...(r.back ? { back: [r.back.rule, r.back.closed ? 1 : 0] as [RunRule, number] } : {}), ...(r.use !== 'ski' ? { is: r.use } : {}), cannons: r.cannons, snowOn: r.snowOn, made: Math.round(r.made), ...(r.kept >= 0.5 ? { kept: [Math.round(r.kept * 10) / 10, Math.round(r.keptFrom), Math.round(r.keptTo)] } : {}), ...(r.bare ? { bare: spans(r.bare) } : {}), ...(r.cannons && (r.gunFrom > 1 || r.gunTo < r.length - 1) ? { gunFrom: Math.round(r.gunFrom), gunTo: Math.round(r.gunTo) } : {}), ...(r.lights ? { lights: true, lightsOn: r.lightsOn } : {}), ...(r.feature ? { feature: r.feature } : {}) })),
      buildings: this.buildings.map((b) => ({ id: b.id, kind: b.kind, name: b.name, x: r1(b.x), z: r1(b.z), rot: Math.round(b.rot * 100) / 100, open: b.open, price: b.price, ...(b.owner ? { owner: b.owner, family: b.family, site: b.site ?? 0 } : {}), ...(b.owner || b.cost === BUILDING_TYPES[b.kind].cost ? {} : { cost: b.cost }), ...(b.drive ? { drive: b.drive.line.map((v) => Math.round(v)) } : {}), ...(b.extras?.length ? { extras: [...b.extras] } : {}), ...(b.service === 'self' ? { service: b.service } : {}), ...(b.melted ? { melted: true } : {}), ...(b.heap !== undefined ? { heap: b.heap } : {}), ...(b.frosts ? { frosts: b.frosts } : {}) })),
      lifts: this.lifts.map((l) => ({ id: l.id, type: l.type, name: l.name, pts: l.stations.flatMap((p) => [r1(p.x), r1(p.z)]), addons: l.addons, mode: l.mode, summer: l.summer, ...(l.pace !== 'full' ? { pace: l.pace } : {}), ...(l.pace === 'auto' || l.paceNow !== l.pace ? { paceNow: l.paceNow } : {}), ...(l.sections.some((s) => s.shut) ? { shut: l.sections.map((s) => (s.shut ? 1 : 0)) } : {}), ...(l.days === 'busy' ? { days: 'busy' as const } : {}), ...(l.back ? { back: l.back } : {}) })),
      heights,
      cleared,
      transport: { ...this.transport },
      ...((Object.keys(RULES_USUAL) as (keyof Rules)[]).some((k) => this.rules[k] !== RULES_USUAL[k]) ? { rules: Object.fromEntries((Object.keys(RULES_USUAL) as (keyof Rules)[]).filter((k) => this.rules[k] !== RULES_USUAL[k]).map((k) => [k, this.rules[k]])) as Partial<Rules> } : {}),
      ...(this.plans.length ? { plans: this.plans.map((p) => ({ name: p.name, runs: p.runs.map((x) => [...x] as Plan['runs'][number]), lifts: p.lifts.map((x) => [...x] as Plan['lifts'][number]), houses: p.houses.map((x) => [...x] as Plan['houses'][number]) })) } : {}),
    };
  }

  /** Rebuild a saved resort on a freshly generated mountain. */
  restore(data: SaveData): void {
    const w = this.world;
    const n = this.n;
    for (let c = 0; c < data.heights.length; c += 2) {
      const k = data.heights[c];
      if (k >= 0 && k < w.heights.length) w.heights[k] = w.baseHeights[k] + data.heights[c + 1] / 100;
    }
    for (let c = 0; c < data.cleared.length; c += 2) w.cleared.fill(1, data.cleared[c], data.cleared[c] + data.cleared[c + 1]);
    const all: Rect = { i0: 0, j0: 0, i1: n - 1, j1: n - 1 };
    if (data.heights.length) this.emit({ kind: 'heights', rect: all });
    // numbers are kept only if everything saved has one and no two are the same
    const ids = [...data.lifts, ...data.runs, ...(data.trails ?? []), ...(data.buildings ?? [])].map((x) => x.id);
    const keep = ids.every((id) => typeof id === 'number' && id > 0) && new Set(ids).size === ids.length;
    const idOf = (x: { id?: number }) => (keep ? x.id : undefined);
    for (const l of data.lifts) {
      if (!LIFT_TYPES[l.type]) continue;
      const flat = l.pts ?? [...(l.a ?? []), ...(l.b ?? [])];
      const pts: { x: number; z: number }[] = [];
      for (let c = 0; c + 1 < flat.length; c += 2) pts.push({ x: flat[c], z: flat[c + 1] });
      if (pts.length < 2) continue;
      // (saves from before the paces kept a share of the chairs on the line: any fewer than all is now 'half')
      const pace = l.pace && (l.pace === 'auto' || PACES[l.pace]) ? l.pace : l.carriers !== undefined && l.carriers < 1 ? 'half' : 'full';
      const lift = this.addLift(this.planLift(l.type, pts, true), { name: l.name, record: false, apply: false, addons: l.addons, mode: l.mode, summer: l.summer, pace, paceNow: l.paceNow && PACES[l.paceNow] ? l.paceNow : undefined, shut: l.shut?.map((v) => !!v), id: idOf(l) });
      if (l.days === 'busy') lift.days = 'busy';
      if (l.back === 'auto' || l.back === 'open' || l.back === 'closed') lift.back = l.back;
    }
    for (const r of data.runs) {
      const run = this.addRun(this.planRun(r.points, r.width, true), { name: r.name, smooth: r.smooth, bench: r.bench, record: false, apply: false, summerUse: r.summer === 'bike' || r.summer === 'both' || r.summer === 'rest' ? r.summer : 'walk', groom: r.groom, groomAt: r.groomAt, closed: r.closed, cannons: r.cannons, snowOn: r.snowOn, made: r.made, gunFrom: r.gunFrom, gunTo: r.gunTo, lights: r.lights, lightsOn: r.lightsOn, id: idOf(r) });
      if (r.fit || run.summerUse === 'bike' || run.summerUse === 'both') run.bikeFit = true;
      if (r.rule === 'ski' || r.rule === 'path') run.rule = r.rule;
      if (Array.isArray(r.back)) run.back = { rule: r.back[0] === 'ski' || r.back[0] === 'path' ? r.back[0] : 'auto', closed: !!r.back[1] };
      run.use = r.is === 'path' || r.is === 'none' ? r.is : 'ski';
      if (Array.isArray(r.kept) && r.kept.length === 3 && r.kept[0] > 0) {
        run.kept = r.kept[0];
        run.keptFrom = clamp(r.kept[1], 0, run.length);
        run.keptTo = clamp(r.kept[2], run.keptFrom, run.length);
      }
      if (r.feature && RUN_FEATURES[r.feature]) run.feature = r.feature;
      // the ropes as they stood: the morning's verdict holds for the rest of that day
      if (r.bare) {
        run.bare = new Uint8Array(run.count);
        for (let q = 0; q + 1 < r.bare.length; q += 2) run.bare.fill(1, r.bare[q], Math.min(run.count, r.bare[q + 1] + 1));
      }
    }
    for (const t of data.trails ?? []) {
      if (!Array.isArray(t.points) || t.points.length < 4) continue;
      const trail = this.addTrail(this.planTrail(t.points, !!t.track), { name: t.name, record: false, id: idOf(t), use: t.use, fit: !!t.fit, rule: t.rule, closed: !!t.closed });
      trail.use = t.is === 'none' ? 'none' : t.is === 'track' && trail.track ? 'track' : 'path';
      if (Array.isArray(t.back)) trail.back = { rule: t.back[0] === 'path' ? 'path' : 'auto', closed: !!t.back[1] };
    }
    for (const b of data.buildings ?? []) {
      if (!BUILDING_TYPES[b.kind]) continue;
      const built = this.addBuilding(this.planBuilding(b.kind, b.x, b.z, b.rot, -1, false, true), { name: b.name, record: false, apply: false, id: idOf(b), owner: b.owner, family: b.family, site: b.site });
      built.open = b.open !== false;
      built.price = b.price ?? 1;
      if (b.cost) built.cost = b.cost;
      // the road in to a car park: as it was laid
      if (built.kind === 'parking' && Array.isArray(b.drive) && b.drive.length >= 4) built.drive = driveFromLine(this.world, b.drive, built.x, built.z);
      if (b.extras) built.extras = b.extras.filter((x) => EXTRAS[x] && EXTRAS[x].kinds.includes(b.kind));
      if (b.service === 'self') built.service = 'self';
      if (b.melted) built.melted = true;
      if (built.kind === 'depot' && typeof b.heap === 'boolean') built.heap = b.heap;
      if (built.kind === 'depot' && b.frosts) built.frosts = Math.max(0, Math.round(b.frosts));
    }
    // a car park from before roads were laid gets the one it would have had (now that everything stands that it has to keep off)
    for (const b of this.buildings) if (b.kind === 'parking' && !b.drive) b.drive = this.driveTo(b.x, b.z, b.id);
    // addRun marked smooth runs without touching the ground; the saved heights already carry it
    this.clearRoad();
    this.stampPaved();
    this.emit({ kind: 'layers', rect: all });
    // where the resort begins follows the saved car park
    this.syncArrival();
    if (data.transport) {
      const t = data.transport;
      this.transport = {
        buses: Math.max(0, Math.min(BUS_MOST, Math.round(Number(t.buses ?? 1)) || 0)),
        fee: Math.max(0, Math.min(PARKING_FEES.length - 1, Math.round(Number(t.fee ?? 0)) || 0)),
        fullFree: !!t.fullFree,
        valleyBus: !!t.valleyBus,
        rail: !!t.rail,
        coaches: !!t.coaches,
        parkRide: !!t.parkRide,
      };
    }
    this.rules = { ...RULES_USUAL };
    const saved = data.rules ?? {};
    if (WALK_ACROSS.includes(Number(saved.walkAcross))) this.rules.walkAcross = Number(saved.walkAcross);
    if (OPEN_AT.includes(Number(saved.openAt))) this.rules.openAt = Number(saved.openAt);
    if (GUNS_TO.includes(Number(saved.gunsTo))) this.rules.gunsTo = Number(saved.gunsTo);
    if (saved.depot !== undefined && DEPOT_AT.includes(Number(saved.depot))) this.rules.depot = Number(saved.depot);
    if (saved.lightDays === 'busy') this.rules.lightDays = 'busy';
    if (saved.houses === 'always') this.rules.houses = 'always';
    if (saved.quiet === 'set') this.rules.quiet = 'set';
    this.plans = (Array.isArray(data.plans) ? data.plans : [])
      .filter((p) => p && typeof p.name === 'string' && Array.isArray(p.runs) && Array.isArray(p.lifts) && Array.isArray(p.houses))
      .slice(0, PLANS_MOST)
      .map((p) => ({ name: p.name.slice(0, 24), runs: p.runs.map((x) => [...x] as Plan['runs'][number]), lifts: p.lifts.map((x) => [...x] as Plan['lifts'][number]), houses: p.houses.map((x) => [...x] as Plan['houses'][number]) }));
    this.clearHistory();
  }

  /** Lay out the generator's suggested first lift and runs, by the same rules as the player's. */
  buildStarter(): void {
    // a mountain whose resort begins at a car park is handed over bare: where it starts is the player's to say
    if (this.world.arrival === 'carpark') {
      this.clearHistory();
      return;
    }
    const s = this.world.starter;
    let lift = this.planLift('chair4', [s.liftBase, s.liftTop]);
    if (lift.issues.length) lift = this.planLift('gondola', [s.liftBase, s.liftTop]);
    if (!lift.issues.length) this.addLift(lift, { name: 'Dorfbahn', record: false });
    for (const r of s.runs) {
      let plan = this.planRun(r.points, r.width);
      if (r.name === 'Panorama') {
        // the way home has to be one that most people can ski: where it is not, the founders graded it
        for (let pass = 0; pass < 3 && plan.cls > 1 && !plan.issues.length; pass++) {
          if (!this.easePitch(plan, Math.max(0.22 - pass * 0.015, plan.avgGrade * 1.12))) continue;
          const eased = this.planRun(r.points, r.width);
          // no help, or harm: put the ground back
          if (eased.issues.length || eased.maxGrade >= plan.maxGrade) {
            this.undo();
            continue;
          }
          plan = eased;
        }
      }
      if (!plan.issues.length) this.addRun(plan, { name: r.name, record: false });
    }
    this.buildNursery();
    this.clearHistory();
  }

  /** A beginners' corner on the home meadows: a short drag lift with a gentle run beside it. */
  private buildNursery(): void {
    const w = this.world;
    const v = w.village;
    /** is a straight line clear of the runs and lifts already there? */
    const free = (ax: number, az: number, bx: number, bz: number): boolean => {
      const len = Math.hypot(bx - ax, bz - az);
      for (let d = 0; d <= len; d += 12) {
        const x = ax + ((bx - ax) * d) / len;
        const z = az + ((bz - az) * d) / len;
        const k = clamp(Math.round((z + this.half) / this.cell), 0, this.n - 1) * this.n + clamp(Math.round((x + this.half) / this.cell), 0, this.n - 1);
        if (w.pisteCover[k] > 0.2 || w.padCover[k] > 0.2 || this.liftAt(x, z) || this.blockedBy(x, z, 14)) return false;
        // (and not across the valley road, nor hard by it)
        if (this.roadDistance(x, z) < 45) return false;
      }
      return true;
    };
    let best: { lift: LiftPlan; run: RunPlan; score: number } | null = null;
    for (let ring = 0; ring < 5; ring++) {
      const dist = v.r + 50 + ring * 80;
      for (let a = 0; a < 24; a++) {
        const ang = (a / 24) * Math.PI * 2;
        const bx = v.x + Math.cos(ang) * dist;
        const bz = v.z + Math.sin(ang) * dist;
        if (!this.inBounds(bx, bz, 260)) continue;
        const g = this.groundSlope(bx, bz);
        const gl = Math.hypot(g.dx, g.dz) || 1;
        if (g.grade < 0.03 || g.grade > 0.22) continue;
        for (const len of [240, 320]) {
          // uphill from the foot
          const tx = bx - (g.dx / gl) * len;
          const tz = bz - (g.dz / gl) * len;
          if (!this.inBounds(tx, tz, 260) || !free(bx, bz, tx, tz)) continue;
          const lift = this.planLift('drag', [{ x: bx, z: bz }, { x: tx, z: tz }]);
          if (lift.issues.length || lift.notes.length) continue;
          for (const side of [1, -1]) {
            const ox = (-g.dz / gl) * 34 * side;
            const oz = (g.dx / gl) * 34 * side;
            if (!free(tx + ox, tz + oz, bx + ox, bz + oz)) continue;
            const run = this.planRun([lift.top.x + ox * 0.75, lift.top.z + oz * 0.75, (tx + bx) / 2 + ox, (tz + bz) / 2 + oz, lift.base.x + ox * 0.75, lift.base.z + oz * 0.75], 34);
            if (run.issues.length) continue;
            const score = Math.abs(run.avgGrade - 0.1) * 12 + run.cls * 3 + (lift.forestArea + run.forestArea) / 15000 + ring * 0.45 + run.notes.length;
            if (!best || score < best.score) best = { lift, run, score };
          }
        }
      }
    }
    if (!best) return;
    // a nursery slope is a green one: where the meadow is a little too steep, the founders eased it
    let run = best.run;
    for (let pass = 0; pass < 3 && run.cls > 0; pass++) {
      if (!this.easePitch(run, 0.125 - pass * 0.01, 5)) continue;
      const eased = this.planRun(run.points, run.width);
      const lift = this.planLift('drag', [best.lift.base, best.lift.top]);
      if (eased.issues.length || lift.issues.length || eased.maxGrade >= run.maxGrade) {
        this.undo();
        continue;
      }
      run = eased;
      best.lift = lift;
    }
    this.addLift(best.lift, { name: 'Übungslift', record: false });
    this.addRun(this.planRun(run.points, run.width), { name: 'Kinderwiese', record: false });
  }
}
