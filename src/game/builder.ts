import * as THREE from 'three/webgpu';
import type { MapControls } from 'three/addons/controls/MapControls.js';
import { World } from '../gen/terrain';
import { Overlays } from '../render/overlays';
import { U } from '../render/shared';
import { ADDONS, AddonId, LIFT_ORDER, LIFT_TYPES, LiftPace, LiftTypeId, PACES, PACE_ORDER, liftCapacity, liftNoun, ropeSpeed, runningRate, onSnow } from '../sim/liftTypes';
import { Economy, PRICE_LEVEL, PRICE_NAMES, TRACK_PASS } from '../sim/economy';
import { driveCharge } from '../sim/drive';
import { boardFlat } from '../sim/network';
import { BUILDING_GROUPS, BUILDING_TYPES, dormBedsOf, extraCost, hasExtra, seatsOf, serviceCost, spendFactor, wagesOf, BrushKind, Building, BuildingKind, BuildingPlan, CANNON_COST_PER_M, CANNON_TARGET, DIFFICULTIES, HELICOPTER_AFTER, HELICOPTER_COST, LIGHT_POWER_PER_M, EARTH_COST, GRADE_LIMITS, GradePlan, Lift, LiftMode, LiftPlan, PISTE_SNOW, PISTE_SNOW_AT, RUN_STEP, RUN_WIDTH_MAX, RUN_WIDTH_MIN, Resort, Run, RunLink, RunPlan, SNOW_COST, SNOW_GOOD, SNOW_MIN, WORKSHOP_SAVING, gradeClass, servesGuests, PARKING_MAIN, PARKING_MORE, runsInParts, sectionName, BIKE_FIT_PER_M, BIKE_UPKEEP_PER_M, PATH_UPKEEP_PER_M, SUMMER_USE_LABEL, SummerUse, TRACK_FROM, TRACK_LIMITS, TRACK_SET_PER_M, TRACK_SNOW, TRACK_STEEPEST, TRACK_UNTIL, TRAIL_LIMITS, PATH_CLEAR, RunRule, SKI_UNTIL, WINTER_PATH_PER_M, DEPOT_AT } from '../sim/resort';
import { BASE_NEAR, DEPOT_REACH, DEPOT_SNOW, DEPOT_SUMMER, EXTRAS, ExtraId, GARAGE_PLACES, IGLOO_BUILDS, IGLOO_MELTS, LOCKER_FEE, MEETING_LESSONS, RESERVOIR_COST, RUN_FEATURES, RUN_FEATURE_ORDER, RunFeatureId, SERVED, STAFF_HOUSE, Service, extrasFor } from '../sim/extras';
import { buyPrice } from '../sim/village';
import { goneSince, ropedWord, snowNow } from '../sim/runwords';
import { STATE_HEX, houseState, liftState, runState } from '../ui/opening';
import { SEASON_DAYS } from '../sim/wind';
import { AvPath, BLAST_REACH, BLAST_SHOTS, DANGER_WORDS, SHOT_COST } from '../sim/avalanche';
import { BuildUi, CardAction, CardControl, CardModel, MapMode, ToolId, createBuildUi } from '../ui/build';
import { onEscape } from '../ui/windows';

export interface BuilderDeps {
  world: World;
  resort: Resort;
  camera: THREE.PerspectiveCamera;
  dom: HTMLElement;
  controls: MapControls;
  overlays: Overlays;
  /** throw the resort away and start again on the same mountain */
  onReset(): void;
  /** the money: everything built is paid for from it */
  economy?: Economy;
  /** today's number in the calendar: a build undone the same day is refunded in full */
  today?(): number;
  /** show the building being placed where it would stand */
  onBuildingPreview?(plan: BuildingPlan | null, moving?: number): void;
  /** live figures from the running resort, added to the cards */
  insight?: {
    lift(l: Lift): [string, string][];
    run(r: Run): [string, string][];
    building?(b: Building): [string, string][];
    resort(): [string, string][];
    /** what to aim for next, in a line; '' when there is nothing */
    goal?(): string;
    /** a line about one of the old village houses at this place, if there is something to say */
    houseNote?(x: number, z: number): string | null;
    /** something that has stopped the resort and stays true until it is put right, in a line; '' when there is nothing */
    alert?(): string;
    /** how many people are on a lift's chairs or in its cabins now */
    aboard?(l: Lift): number;
    /** things worth knowing about a run or lift right now */
    liftNotes?(l: Lift): string[];
    runNotes?(r: Run): string[];
    /** why a run is shut today by something other than its owner (a race on it), in a sentence; '' when it is not */
    runHeld?(r: Run): string;
    /** where a lift's riders go, as shares that add up to 100 % */
    liftGoing?(l: Lift): CardModel['going'];
    buildingNotes?(b: Building): string[];
  };
  /** a snow depot: how its heap stands, in a few words; whether it has one; and the owner's word to spread it now */
  depot?: {
    heap(b: Building): string;
    ready(b: Building): boolean;
    spread(b: Building): void;
  };
  /** the snow map: how things stand now, in a few sentences, and what lies at a place */
  snow?: {
    note(): string;
    at(x: number, z: number): string;
  };
  /** the map of where people are heading: the day's journeys in a few sentences, and what the tally says of a place */
  wishes?: {
    note(): string;
    at(x: number, z: number): string;
  };
  /** the avalanche map: the day's danger in a few sentences, and the path over a place */
  danger?: {
    note(): string;
    at(x: number, z: number): string;
  };
}


export interface Builder {
  ui: BuildUi;
  readonly tool: ToolId;
  /** which map view is on, '' for none */
  readonly mapMode: string;
  setTool(t: ToolId): void;
  update(dt: number): void;
  /** show a run, a lift or a building in the card, as if it had been clicked */
  select(kind: 'run' | 'lift' | 'building', id: number): void;
  /** put a map view up (it stays up if it already is) */
  showMap(id: string): void;
}

const BRUSHES: ToolId[] = ['raise', 'lower', 'smooth', 'level'];
const BRUSH_TITLE: Record<string, string> = { raise: 'Raise ground', lower: 'Lower ground', smooth: 'Smooth ground', level: 'Level ground' };

const metres = (v: number) => `${Math.round(v).toLocaleString('en')} m`;
const percent = (v: number) => `${Math.round(v * 100)} %`;
// under ten thousand a tenth still matters: wages of € 1,300 are not "€ 1 k"
const money = (v: number) => (v >= 1e6 ? `€ ${(v / 1e6).toFixed(v >= 1e7 ? 1 : 2)} M` : v >= 9950 ? `€ ${Math.round(v / 1000)} k` : v >= 1000 ? `€ ${(v / 1000).toFixed(1).replace(/\.0$/, '')} k` : `€ ${Math.round(v)}`);
const clock = (s: number) => `${Math.floor(s / 60)} min ${String(Math.round(s % 60)).padStart(2, '0')} s`;
const cubic = (v: number) => `${Math.round(v).toLocaleString('en')} m³`;
const cap = (t: string) => t[0].toUpperCase() + t.slice(1);
const days = (share: number) => {
  const d = share * SEASON_DAYS;
  return d < 0.15 ? 'almost never' : d < 0.6 ? 'a day in some winters' : d < 1.5 ? 'about a day a winter' : `about ${Math.round(d)} days a winter`;
};
const FACING = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];

/** Turns clicks and drags on the mountain into runs, lifts and earthworks, and keeps the panel current. */
export function createBuilder(d: BuilderDeps): Builder {
  const { world, resort, camera, dom, controls, overlays } = d;
  const eco = d.economy;
  const today = () => d.today?.() ?? 0;
  /** the avalanche paths that reach something of the resort's */
  const overResort = (): AvPath[] => {
    const av = resort.avalanches;
    if (av.stale) av.refresh(resort);
    return av.paths.filter((p) => p.minSize <= 4);
  };
  /** when something shut until a day stamp (day and its fraction) opens again, in words */
  const until = (stamp: number): string => {
    const days = Math.floor(stamp + 1e-6) - today();
    const h = (stamp - Math.floor(stamp + 1e-6)) * 24;
    const at = `at ${Math.floor(h + 0.01)}:${String(Math.round((h % 1) * 60) % 60).padStart(2, '0')}`;
    return days <= 0 ? `today ${at}` : days === 1 ? `tomorrow ${at}` : `in ${days} days`;
  };
  const list = (names: string[]) => (names.length <= 2 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);
  const half = world.size / 2;
  /** What comes back when something is pulled down: the machinery and fittings sell second-hand, a piste does not. */
  const SALVAGE = 0.3;
  /** the kind of lift picked on a lift's card to rebuild it as, until it is built or something else is selected */
  let rebuildAs: { id: number; type: LiftTypeId } | null = null;
  /** when the snow map's words are next brought up to date */
  let noteAt = 0;
  /** the stretch of the selected run the player is choosing for snow cannons, in metres down from its top */
  let gunPlan: { id: number; from: number; to: number } | null = null;
  /** something picked on a card that costs or returns money: nothing is bought or sold until its button is pressed */
  let staged:
    | { what: 'addon'; id: number; addon: AddonId; on: boolean }
    | { what: 'cannons' | 'lights'; id: number; on: boolean }
    | { what: 'bikes'; id: number; use: SummerUse }
    | { what: 'extra'; id: number; extra: ExtraId; on: boolean }
    | { what: 'service'; id: number; service: Service }
    | { what: 'feature'; id: number; feature: RunFeatureId | null }
    | null = null;
  /** The chosen stretch for a run: what the sliders say, or else where its cannons stand (all of it if it has none). */
  const stretchOf = (r: Run): { from: number; to: number } => {
    if (gunPlan && gunPlan.id === r.id) return { from: Math.min(gunPlan.from, r.length), to: Math.min(gunPlan.to, r.length) };
    return { from: r.cannons ? r.gunFrom : 0, to: r.cannons ? r.gunTo : r.length };
  };
  /** What moving a fitted run's cannons to the chosen stretch costs: new metres at full price, less what the ones taken out fetch. */
  const moveCost = (r: Run): { cost: number; added: number; removed: number } => {
    const st = stretchOf(r);
    const kept = Math.max(0, Math.min(st.to, r.gunTo) - Math.max(st.from, r.gunFrom));
    const added = st.to - st.from - kept;
    const removed = r.gunTo - r.gunFrom - kept;
    return { cost: Math.round((added * CANNON_COST_PER_M - removed * CANNON_COST_PER_M * SALVAGE) / 100) * 100, added, removed };
  };

  let tool: ToolId = 'inspect';
  /** `trail`: the tool is laying a summer trail, not a piste, and `use` is what the trail is for */
  const run = { points: [] as number[], width: 40, smooth: false, bench: false, trail: false, track: false, use: 'walk' as SummerUse };
  /** everything a trail can join: the pistes and the other trails */
  const allPaths = (): Run[] => [...resort.runs, ...resort.trails];
  /** a trail's steepness as the card's strip draws it: in the colours of a path's grades, not a piste's */
  const trailStrip = (p: RunPlan): Float32Array => {
    const [a, b, c] = p.track ? TRACK_LIMITS : TRAIL_LIMITS;
    const [A, Bq, C] = GRADE_LIMITS;
    return Float32Array.from(p.steep, (v) => (v < a ? (v / a) * A : v < b ? A + ((v - a) / (b - a)) * (Bq - A) : v < c ? Bq + ((v - b) / (c - b)) * (C - Bq) : C + (v - c)));
  };
  /** what cutting the planned run in would take, while that setting is chosen */
  let benchPlan: ReturnType<Resort['benchEstimate']> | null = null;
  /** the lift being placed: its kind, the stations clicked so far, and whether the next click is a mid-station */
  /** `station`: the standing lift that is being given a mid-station, or (with `leg`) a new leg; -1 while a new lift is laid */
  const lift = { type: 'chair4' as LiftTypeId, pts: [] as { x: number; z: number }[], bend: false, station: -1, leg: false };
  /** the lift that is being given a mid-station, while the lift tool is used for that */
  const stationOf = (): Lift | null => (lift.station >= 0 ? (resort.lifts.find((x) => x.id === lift.station) ?? null) : null);
  let stationPlan: { plan: LiftPlan; cost: number; straight: boolean; leg?: 'top' | 'base' } | null = null;
  /** What a click here would add to the lift being worked on: a mid-station, or a new leg. */
  const planOn = (l: Lift, x: number, z: number): NonNullable<typeof stationPlan> => {
    if (!lift.leg) return resort.planStation(l, x, z);
    const lp = resort.planLeg(l, x, z);
    return { plan: lp.plan, cost: lp.cost, straight: false, leg: lp.end };
  };
  /** the mid-station of the selected lift that its card offers to take out */
  let dropStation: { id: number; k: number } | null = null;
  let gradeA: { x: number; z: number } | null = null;
  let gradeWidth = 26;
  const brush = { radius: 48, strength: 50 };
  let painting = false;
  let levelTo = 0;
  let lastVolume = 0;
  let selected: { kind: 'run' | 'lift' | 'building'; id: number } | null = null;
  /** `turn`: turned by hand from the way it would face, radians; `moving`: the id of a house being taken somewhere else */
  const building = { kind: 'hut' as BuildingKind, turn: 0, moving: -1 };
  const planHouse = (x: number, z: number): BuildingPlan => {
    const p = resort.planBuilding(building.kind, x, z, undefined, building.moving);
    return building.turn ? resort.planBuilding(building.kind, x, z, p.rot + building.turn, building.moving) : p;
  };
  let buildingPlan: BuildingPlan | null = null;
  /** which map view is on: '' for none */
  let mapMode = '';
  let lastMap = 'slope';
  let dirty = true;
  let liveAt = 0;
  let resetArmed = 0;

  let runPlan: RunPlan | null = null;
  let liftPlan: LiftPlan | null = null;
  let gradePlan: GradePlan | null = null;

  const pointer = { x: 0, y: 0, inside: false, down: false, downX: 0, downY: 0, downT: 0 };
  const hover = { x: 0, z: 0, ok: false };
  let lastClickT = 0;
  /** On a touch screen there is no hover to preview with: the first tap shows the plan, a second on the same spot (or the button) builds it. */
  let armed: { sx: number; sy: number; x: number; z: number } | null = null;
  /** say once why a tapped plan cannot be built: on a small screen the card's messages may be out of sight */
  let armedTell = false;
  const wantsConfirm = () => tool === 'building' || (tool === 'lift' && lift.pts.length >= 1) || (tool === 'grade' && !!gradeA);
  let lastClickX = 0;
  let lastClickY = 0;

  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  /** the last pick landed on the mountain, but beyond the land that can be built on */
  let offLand = false;
  /** the existing run the point under the pointer has snapped onto, while laying a run */
  let snapRun: Run | null = null;
  /** Shift held: place run points exactly where the pointer is, without snapping */
  let free = false;
  /** The ground under a screen position, by walking the view ray down onto the height map. */
  const pickGround = (cx: number, cy: number, out: { x: number; z: number }): boolean => {
    offLand = false;
    const r = dom.getBoundingClientRect();
    ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const o = ray.ray.origin;
    const v = ray.ray.direction;
    let t = 0;
    let prev = 0;
    for (let i = 0; i < 300 && t < 40000; i++) {
      const gap = o.y + v.y * t - world.heightAt(o.x + v.x * t, o.z + v.z * t);
      if (gap < 0.05) {
        // close in on the surface between the last two steps
        let lo = prev;
        let hi = t;
        for (let k = 0; k < 10; k++) {
          const mid = (lo + hi) / 2;
          if (o.y + v.y * mid - world.heightAt(o.x + v.x * mid, o.z + v.z * mid) > 0) lo = mid;
          else hi = mid;
        }
        out.x = o.x + v.x * hi;
        out.z = o.z + v.z * hi;
        offLand = !(Math.abs(out.x) < half - 8 && Math.abs(out.z) < half - 8);
        return !offLand;
      }
      prev = t;
      t += Math.max(1, gap * 0.5);
    }
    return false;
  };

  /** Pick the ground under a screen position; while laying a run, pull it onto a run it lands on. */
  const aim = (cx: number, cy: number): boolean => {
    snapRun = null;
    if (!pickGround(cx, cy, hover)) return false;
    if (tool === 'run' && !free) {
      const hit = run.trail ? resort.snapToRun(hover.x, hover.z, 14, allPaths()) : resort.snapToRun(hover.x, hover.z);
      if (hit) {
        hover.x = hit.x;
        hover.z = hit.z;
        snapRun = hit.run;
      }
    }
    return true;
  };

  /** Plain words for the runs a run meets. */
  const linkLines = (links: RunLink[]): string[] => {
    const out: string[] = [];
    for (const l of links) {
      const t = l.kind === 'start' ? `Starts on ${l.run.name}` : l.kind === 'end' ? `Ends on ${l.run.name}: skiers carry on down it` : `Crosses ${l.run.name}`;
      if (!out.includes(t)) out.push(t);
    }
    return out;
  };

  const MAPS: MapMode[] = [
    {
      id: 'slope',
      label: 'Slope map',
      key: '1',
      about: 'How steep the ground is, measured as runs are. Arrows point downhill and grow with the pitch; lines join ground of equal height, 20 m apart.',
      chips: [
        ['#3fb45f', `under ${GRADE_LIMITS[0] * 100}%`],
        ['#2f7fe0', `to ${GRADE_LIMITS[1] * 100}%`],
        ['#e2483d', `to ${GRADE_LIMITS[2] * 100}%`],
        ['#23272d', 'steeper'],
      ],
    },
    {
      id: 'wind',
      label: 'Wind map',
      key: '2',
      about: `Where the wind bites. It mostly blows from the ${resort.wind.from}; crests and open shoulders catch it, hollows and forest are sheltered. A chairlift on yellow ground loses a day in some winters, on red several days of every one.`,
      ramp: { css: 'linear-gradient(90deg, #1f8a84, #e9dc9a, #cf3560)', low: 'sheltered', high: 'exposed' },
    },
    {
      id: 'traffic',
      label: 'Traffic map',
      key: '3',
      about: 'Where people ski. The busier the snow, the hotter it glows; yesterday’s tracks fade. Cold runs are ones nobody wants or nobody can reach.',
      ramp: { css: 'linear-gradient(90deg, #2b6f9c, #f2c14e, #ea4a2d, #fff1dc)', low: 'a few', high: 'packed' },
    },
    {
      id: 'snow',
      label: 'Snow map',
      key: '4',
      about: 'How deep the snow lies. More falls the higher you go, and below the freezing level it comes as rain. Sunny faces and wind-blown crests hold less, shaded faces and lee hollows more. The pistes are drawn in a scale of their own, with the snow that lies on them now, machine snow included.',
      chips: [
        ['#7a5a3a', 'bare'],
        ['#e08a2e', 'under 8 cm: too thin to ski'],
        ['#f2d86a', 'thin'],
        ['#e0245e', 'freezing level'],
        ['#ffffff', 'white lines: fresh snow'],
      ],
      ramp: { css: 'linear-gradient(90deg, #f4efc4 0%, #c9ecf7 14%, #7cc4f2 32%, #3f86e0 52%, #3a4fc4 74%, #5b2f99 100%)', low: '25 cm', high: '3 m' },
      // the pistes: pink where there is too little, white at what skis well, green the deeper it lies
      ramp2: { label: 'On the pistes', css: `linear-gradient(90deg, ${PISTE_SNOW.map(([at, hex]) => `${hex} ${Math.round(PISTE_SNOW_AT(at) * 100)}%`).join(', ')})`, ticks: [[SNOW_MIN, `${SNOW_MIN}`], [SNOW_GOOD, `${SNOW_GOOD}`], [60, '60'], [100, '100']].map(([at, t]) => [PISTE_SNOW_AT(at as number), t as string] as [number, string]), low: 'bare', high: '1.5 m' },
    },
    {
      id: 'danger',
      label: 'Avalanche map',
      key: '5',
      about: 'Where avalanches start (hatched) and the ground their biggest slides would cross, in the colour of each path’s danger today.',
      chips: [
        ['#8fd16a', 'low'],
        ['#f2d83a', 'moderate'],
        ['#f29a2e', 'considerable'],
        ['#e2362e', 'high'],
        ['#7a1420', 'very high'],
      ],
    },
    {
      id: 'view',
      label: 'Views map',
      key: '6',
      about: 'Where the mountain has a view: worked out from its shape, by how much country lies open below a place. A terrace, a platform or rooms on gold ground earn more, people ride up to eat there, and a piste across it is liked for it. On hatched ground the sun can be watched going down. Standing trees hide a view until they are felled.',
      chips: [['#f0762a', 'hatched: open to the sunset']],
      ramp: { css: 'linear-gradient(90deg, #39424e 0%, #3f7f9e 30%, #efc750 58%, #fff3cf 100%)', low: 'no view', high: 'breathtaking' },
    },
    {
      id: 'wishes',
      label: 'Where people are heading',
      key: '7',
      about: 'Each line runs from the station where people got on a lift to the place they went: the run they skied next, the table they rode up hungry for, the village, a view, the way home. The more of them, the thicker the line.',
      chips: [
        ['#6fb7ff', 'to a run'],
        ['#ffb44d', 'to a table'],
        ['#d59cff', 'to the village'],
        ['#5fe0c8', 'to a view'],
        ['#b8d977', 'to a path'],
        ['#b9c2d0', 'home'],
      ],
    },
    {
      id: 'state',
      label: 'Open and shut',
      key: '8',
      about: 'What every run, trail, lift and house is today. Click one for its card and its switch; the window Open and shut lists them part by part.',
      chips: [
        ['#4fd18b', 'skied, running, open'],
        ['#52c7d9', 'a path'],
        ['#aab4c2', 'at rest by its rule'],
        ['#ffc15e', 'wants a look'],
        ['#ff7a6b', 'stopped or roped off'],
        ['#5d6675', 'shut by you'],
      ],
    },
  ];

  const ui = createBuildUi({
    maps: MAPS,
    onTool: (t) => setTool(t),
    onClose: () => {
      clearPending();
      if (tool !== 'inspect') setTool('inspect');
      selected = null;
      dirty = true;
    },
    onUndo: () => undo(),
    onMap: (id) => setMap(id),
    onControl(id, value) {
      if (id === 'width') run.width = Number(value);
      else if (id === 'runKind') {
        run.trail = value !== 'run';
        run.track = value === 'track';
        run.points.length = 0;
      } else if (id === 'trailUse') run.use = value === 'bike' || value === 'both' ? value : 'walk';
      else if (id === 'summerUse' && selected?.kind === 'run') {
        // what a run or a trail is for in summer; shaping it for bikes the first time costs, and waits for the button
        const r = resort.pathById(selected.id);
        const use = String(value) as SummerUse;
        if (!r) staged = null;
        else if ((use === 'bike' || use === 'both') && resort.bikeFitCost(r) > 0) staged = use === r.summerUse ? null : { what: 'bikes', id: r.id, use };
        else {
          staged = null;
          resort.setSummerUse(r.id, use);
        }
      }
      else if (id === 'surface') {
        run.smooth = value !== 'asis';
        run.bench = value === 'cut';
      }
      else if (id === 'radius') brush.radius = Number(value);
      else if (id === 'strength') brush.strength = Number(value);
      else if (id === 'gradeWidth') gradeWidth = Number(value);
      else if (id === 'liftType') {
        lift.type = value as LiftTypeId;
        if (lift.pts.length - 1 > LIFT_TYPES[lift.type].maxBends) lift.pts.length = 1;
        lift.bend = false;
      } else if (id === 'next') lift.bend = value === 'bend';
      else if (id === 'mode' && selected?.kind === 'lift') {
        resort.setLiftMode(selected.id, value as LiftMode);
        const l = resort.lifts.find((x) => x.id === selected!.id);
        const aboard = l ? (d.insight?.aboard?.(l) ?? 0) : 0;
        // a lift is not stopped with people hanging on it
        if (l && value === 'closed' && aboard > 0) ui.toast(`${l.name} takes nobody else on. It turns until the ${aboard} ${aboard === 1 ? 'person' : 'people'} on it are off, about ${Math.max(1, Math.round(l.rideTime / 60))} min, and then stops`);
      }
      else if (id === 'summer' && selected?.kind === 'lift') resort.setLiftSummer(selected.id, value === 'on');
      else if (id === 'pace' && selected?.kind === 'lift') resort.setLiftPace(selected.id, value as LiftPace | 'auto');
      else if (id.startsWith('section:') && selected?.kind === 'lift') {
        const l = resort.lifts.find((x) => x.id === selected!.id);
        const k = Number(id.slice(8));
        if (l) {
          resort.setSectionShut(l.id, k, value === 'shut');
          if (value === 'shut' && (d.insight?.aboard?.(l) ?? 0) > 0) ui.toast(`Nobody else is taken across the ${sectionName(k, l.sections.length)} of ${l.name}. The cabins on it carry on until they are empty`);
        }
      }
      else if (id === 'dropStation' && selected?.kind === 'lift') dropStation = Number(value) > 0 ? { id: selected.id, k: Number(value) } : null;
      else if (id.startsWith('addon:') && selected?.kind === 'lift') {
        const a = id.slice(6) as AddonId;
        const l = resort.lifts.find((x) => x.id === selected!.id);
        const on = value === 'on';
        staged = l && l.addons.includes(a) !== on ? { what: 'addon', id: l.id, addon: a, on } : null;
      }
      else if (id === 'rebuild' && selected?.kind === 'lift') rebuildAs = { id: selected.id, type: value as LiftTypeId };
      else if (id === 'buildingKind') building.kind = value as BuildingKind;
      else if (id === 'buildingGroup') building.kind = (BUILDING_GROUPS.find((g) => g.id === value) ?? BUILDING_GROUPS[0]).kinds[0];
      else if (id === 'groom' && selected?.kind === 'run') resort.setRunGroom(selected.id, value !== 'off', value === 'off' || value === 'on' ? 1 : Number(value) / 100);
      else if (id === 'runRule' && selected?.kind === 'run') {
        // what a run or a trail is open as: by its snow, by the owner's word, or not at all
        const r = resort.pathById(selected.id);
        // (a run shut for a race stays shut until the race is over)
        if (r && !d.insight?.runHeld?.(r)) {
          if (value === 'shut') resort.setRunClosed(r.id, true);
          else {
            resort.setRunClosed(r.id, false);
            resort.setRunRule(r.id, value as RunRule);
          }
        }
      }
      else if ((id === 'cannons' || id === 'lights') && selected?.kind === 'run') {
        // fitting and removing wait for the button; the switch of what is already there works at once
        const r = resort.runs.find((x) => x.id === selected!.id);
        const has = r ? (id === 'cannons' ? r.cannons : r.lights) : false;
        const v = String(value);
        if (!r) staged = null;
        else if (has && v !== 'none') {
          staged = null;
          if (id === 'cannons') setCannons(r.id, v);
          else setLights(r.id, v);
        } else staged = has === (v !== 'none') ? null : { what: id, id: r.id, on: v !== 'none' };
      }
      else if ((id === 'gunFrom' || id === 'gunTo') && selected?.kind === 'run') {
        const r = resort.runs.find((x) => x.id === selected!.id);
        if (r) {
          const st = stretchOf(r);
          // the two ends keep at least 60 m between them
          if (id === 'gunFrom') st.from = Math.max(0, Math.min(Number(value), st.to - 60));
          else st.to = Math.min(r.length, Math.max(Number(value), st.from + 60));
          gunPlan = { id: r.id, from: st.from, to: st.to };
        }
      }
      else if (id.startsWith('extra:') && selected?.kind === 'building') {
        // something added to a building, or taken out of it: waits for the button
        const x = id.slice(6) as ExtraId;
        const b = resort.buildings.find((o) => o.id === selected!.id);
        const on = value === 'on';
        staged = b && hasExtra(b, x) !== on ? { what: 'extra', id: b.id, extra: x, on } : null;
      } else if (id === 'service' && selected?.kind === 'building') {
        const b = resort.buildings.find((o) => o.id === selected!.id);
        const want: Service = value === 'self' ? 'self' : 'table';
        staged = b && (b.service ?? 'table') !== want ? { what: 'service', id: b.id, service: want } : null;
      } else if (id === 'feature' && selected?.kind === 'run') {
        const r = resort.runs.find((o) => o.id === selected!.id);
        const f = value === 'none' ? null : (String(value) as RunFeatureId);
        const no = r && d.insight?.runHeld?.(r) ? 'The course stays as it is until today’s race is over' : r && f ? resort.featureIssue(r, f) : '';
        if (no) {
          staged = null;
          ui.toast(no);
        } else staged = r && (r.feature ?? null) !== f ? { what: 'feature', id: r.id, feature: f } : null;
      }
      else if (id === 'open' && selected?.kind === 'building') resort.setBuilding(selected.id, { open: value === 'on' });
      else if (id === 'prices' && selected?.kind === 'building') resort.setBuilding(selected.id, { price: Number(value) });
      else if (id === 'blastFrom') resort.avalanches.threshold = Math.min(4, Math.max(2, Number(value)));
      else if (id === 'depotAt') resort.setRules({ depot: Number(value) });
      dirty = true;
    },
    onAction(id) {
      if (id === 'confirm') {
        if (!armed) return;
        hover.x = armed.x;
        hover.z = armed.z;
        hover.ok = true;
        armed = null;
        click();
        dirty = true;
      } else if (id === 'build') finishRun();
      else if (id === 'back') {
        run.points.length = Math.max(0, run.points.length - 2);
        dirty = true;
      } else if (id === 'backLift') {
        lift.pts.pop();
        lift.bend = false;
        dirty = true;
      } else if (id === 'cancel') cancel();
      else if (id === 'demolish') demolish();
      else if (id === 'spread' && selected?.kind === 'building') {
        const b = resort.buildings.find((x) => x.id === selected!.id);
        if (b) d.depot?.spread(b);
        dirty = true;
      }
      else if (id === 'buyout' && selected?.kind === 'building') {
        const b = resort.buildings.find((x) => x.id === selected!.id);
        const price = b ? buyPrice(b) : 0;
        if (b && price > 0) {
          const no = eco?.refusal(price) ?? '';
          if (no) ui.toast(no);
          else {
            eco?.build(price);
            resort.buyOut(b.id, price);
            resort.tagMoney(price, today());
            ui.toast(`${b.name} is yours now: its wages, its upkeep and its takings`);
          }
        }
      }
      else if ((id === 'station' || id === 'leg') && selected?.kind === 'lift') {
        const l = resort.lifts.find((x) => x.id === selected!.id);
        if (l) {
          setTool('lift');
          lift.type = l.type;
          lift.station = l.id;
          lift.leg = id === 'leg';
        }
      } else if (id === 'dropStation') takeStation();
      else if (id === 'move' && selected?.kind === 'building') {
        const b = resort.buildings.find((x) => x.id === selected!.id);
        if (b) {
          setTool('building');
          building.kind = b.kind;
          building.moving = b.id;
        }
      } else if (id === 'turnLeft' || id === 'turnRight') {
        building.turn = ((building.turn + ((id === 'turnRight' ? 1 : -1) * Math.PI) / 12 + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
        dirty = true;
      } else if (id === 'rebuild') rebuildLift();
      else if (id === 'staged') buyStaged();
      else if (id === 'unstage') {
        staged = null;
        dropStation = null;
        dirty = true;
      } else if (id === 'moveGuns') moveGuns();
      else if (id === 'bench') cutIn();
      else if (id === 'reset') {
        if (performance.now() < resetArmed) d.onReset();
        else {
          resetArmed = performance.now() + 4000;
          dirty = true;
        }
      }
    },
  });

  /** Can this be paid for? Says why not. */
  const afford = (cost: number): boolean => {
    const no = eco?.refusal(cost) ?? '';
    if (no) ui.toast(no);
    return !no;
  };
  /** Pay for what was just built, and remember the price with it so undo can return it. */
  const charge = (cost: number): void => {
    if (!eco || cost <= 0) return;
    eco.build(cost);
    resort.tagMoney(cost, today());
  };

  /** Rebuild the selected lift as the kind picked on its card. */
  function rebuildLift(): void {
    const l = selected?.kind === 'lift' ? resort.lifts.find((x) => x.id === selected!.id) : null;
    if (!l || !rebuildAs || rebuildAs.id !== l.id || rebuildAs.type === l.type) return;
    const up = resort.planUpgrade(l, rebuildAs.type);
    if (up.plan.issues.length || !afford(up.cost)) return;
    const was = liftNoun(LIFT_TYPES[l.type]);
    if (!resort.upgradeLift(l.id, rebuildAs.type)) return;
    charge(up.cost);
    ui.toast(`${l.name} rebuilt as ${liftNoun(LIFT_TYPES[rebuildAs.type], true)} for ${money(up.cost)}; the ${was} was taken in part exchange`);
    rebuildAs = null;
    dirty = true;
  }

  /** Cut a bench for the selected run where it tilts across. */
  function cutIn(): void {
    const r = selected?.kind === 'run' ? resort.runs.find((x) => x.id === selected!.id) : null;
    if (!r) return;
    const est = resort.benchEstimate(r);
    if (!est.cost || !afford(est.cost)) return;
    const was = r.difficulty;
    const cost = resort.benchRun(r.id);
    if (!cost) return;
    charge(cost);
    ui.toast(`${r.name} cut into the hillside${r.difficulty !== was ? `: it is ${r.difficulty} now, not ${was}` : ''}${eco ? ` · ${money(cost)}` : ''}`);
    dirty = true;
  }

  /** Take out the mid-station picked on the lift's card. */
  function takeStation(): void {
    const l = selected?.kind === 'lift' ? resort.lifts.find((x) => x.id === selected!.id) : null;
    if (!l || !dropStation || dropStation.id !== l.id) return;
    const p = resort.planNoStation(l, dropStation.k);
    if (p.plan.issues.length) return void ui.toast(p.plan.issues[0]);
    if (!afford(p.cost)) return;
    if (!resort.removeStation(l.id, dropStation.k)) return;
    charge(p.cost);
    ui.toast(`${l.name} runs past where the mid-station stood${eco ? ` · ${money(p.cost)}` : ''}`);
    dropStation = null;
    dirty = true;
  }

  function fitAddon(id: number, a: AddonId, on: boolean): void {
    const l = resort.lifts.find((x) => x.id === id);
    if (!l || l.addons.includes(a) === on) return;
    const cost = resort.addonCost(l, a);
    if (on && !afford(cost)) return;
    if (!resort.setLiftAddon(id, a, on)) return;
    if (!eco) return;
    if (on) {
      eco.build(cost);
      ui.toast(`${ADDONS[a].name} fitted to ${l.name} for ${money(cost)}`);
    } else {
      eco.refund(cost * SALVAGE, true);
      ui.toast(`${ADDONS[a].name} taken off ${l.name}: sold on for ${money(cost * SALVAGE)}`);
    }
  }

  /** Buy or sell what was picked on the card. */
  function buyStaged(): void {
    const s = staged;
    if (!s || !selected || s.id !== selected.id) return;
    staged = null;
    if (s.what === 'addon') fitAddon(s.id, s.addon, s.on);
    else if (s.what === 'bikes') {
      const r = resort.pathById(s.id);
      const cost = r ? resort.bikeFitCost(r) : 0;
      if (r && afford(cost)) {
        resort.setSummerUse(r.id, s.use);
        if (cost > 0) eco?.build(cost);
        ui.toast(`${r.name} shaped for bikes for ${money(cost)}: berms, rollers and signs. Riders come for it in summer${s.use === 'both' ? ', and walkers keep their side of it' : ''}`);
      }
    } else if (s.what === 'cannons') setCannons(s.id, s.on ? 'on' : 'none');
    else if (s.what === 'lights') setLights(s.id, s.on ? 'on' : 'none');
    else if (s.what === 'extra') {
      const b = resort.buildings.find((o) => o.id === s.id);
      if (!b) return;
      const cost = extraCost(b.kind, s.extra);
      const x = EXTRAS[s.extra];
      if (s.on) {
        if (!afford(cost)) return;
        resort.setBuildingExtra(b.id, s.extra, true);
        eco?.build(cost);
        resort.tagMoney(cost, today());
        ui.toast(`${x.name} added to ${b.name} for ${money(cost)}: ${x.short}`);
      } else {
        resort.setBuildingExtra(b.id, s.extra, false);
        eco?.refund(cost * SALVAGE, true);
        ui.toast(`${x.name} taken out of ${b.name}: ${money(cost * SALVAGE)} recovered`);
      }
    } else if (s.what === 'service') {
      const b = resort.buildings.find((o) => o.id === s.id);
      if (!b) return;
      const cost = serviceCost(b.kind);
      if (!afford(cost)) return;
      resort.setBuildingService(b.id, s.service);
      eco?.build(cost);
      ui.toast(s.service === 'self' ? `${b.name} refitted for trays for ${money(cost)}: lunch is quicker, the crew smaller, and a guest spends a little less` : `${b.name} refitted for waiters for ${money(cost)}: guests are served at the table again`);
    } else if (s.what === 'feature') {
      const r = resort.runs.find((o) => o.id === s.id);
      if (!r) return;
      const was = r.feature ? RUN_FEATURES[r.feature] : null;
      if (s.feature) {
        const f = RUN_FEATURES[s.feature];
        const cost = f.cost - (was ? was.cost * SALVAGE : 0);
        if (!afford(cost)) return;
        resort.setRunFeature(r.id, s.feature);
        eco?.build(cost);
        ui.toast(`${f.name} laid out on ${r.name} for ${money(cost)}: ${f.short}`);
      } else if (was) {
        resort.setRunFeature(r.id, null);
        eco?.refund(was.cost * SALVAGE, true);
        ui.toast(`${was.name} cleared from ${r.name}: ${money(was.cost * SALVAGE)} recovered`);
      }
    }
    dirty = true;
  }

  /** Snow cannons along a run: 'none' takes them out, 'on' and 'off' fit them if need be and set the switch. */
  function setCannons(id: number, value: string): void {
    const r = resort.runs.find((x) => x.id === id);
    if (!r) return;
    if (value === 'none') {
      if (!r.cannons) return;
      const cost = resort.cannonCost(r, r.gunTo - r.gunFrom);
      resort.setRunCannons(id, { fitted: false, on: false });
      eco?.refund(cost * SALVAGE, true);
      gunPlan = null;
      ui.toast(`Snow cannons taken off ${r.name}: sold on for ${money(cost * SALVAGE)}`);
      return;
    }
    if (!r.cannons) {
      const st = stretchOf(r);
      const cost = resort.cannonCost(r, st.to - st.from);
      if (!afford(cost)) return;
      resort.setRunCannons(id, { fitted: true, on: value === 'on', from: st.from, to: st.to });
      eco?.build(cost);
      gunPlan = null;
      const whole = st.from < 1 && st.to > r.length - 1;
      ui.toast(`Snow cannons along ${whole ? r.name : `${metres(st.to - st.from)} of ${r.name}`} for ${money(cost)}. They run on freezing nights`);
    } else resort.setRunCannons(id, { on: value === 'on' });
  }

  /** Floodlights along a run, for night skiing: 'none' takes them down, 'on' and 'off' put them up if need be and set the switch. */
  function setLights(id: number, value: string): void {
    const r = resort.runs.find((x) => x.id === id);
    if (!r) return;
    const cost = resort.lightCost(r);
    if (value === 'none') {
      if (!r.lights) return;
      resort.setRunLights(id, { fitted: false, on: false });
      eco?.refund(cost * SALVAGE, true);
      ui.toast(`Floodlights taken down on ${r.name}: sold on for ${money(cost * SALVAGE)}`);
      return;
    }
    if (!r.lights) {
      if (!afford(cost)) return;
      resort.setRunLights(id, { fitted: true, on: value === 'on' });
      eco?.build(cost);
      ui.toast(`Floodlights along ${r.name} for ${money(cost)}. It opens again in the evening, from a quarter to six until nine`);
    } else resort.setRunLights(id, { on: value === 'on' });
  }

  /** Move a fitted run's cannons to the stretch the sliders show. */
  function moveGuns(): void {
    const r = selected?.kind === 'run' ? resort.runs.find((x) => x.id === selected!.id) : null;
    if (!r || !r.cannons || !gunPlan || gunPlan.id !== r.id) return;
    const st = stretchOf(r);
    const { cost } = moveCost(r);
    if (cost > 0 && !afford(cost)) return;
    resort.setRunCannons(r.id, { from: st.from, to: st.to });
    if (cost > 0) eco?.build(cost);
    else if (cost < 0) eco?.refund(-cost, true);
    gunPlan = null;
    ui.toast(`Snow cannons on ${r.name} now cover ${metres(st.to - st.from)}${cost > 0 ? `: ${money(cost)}` : cost < 0 ? `: ${money(-cost)} back for the ones taken out` : ''}`);
  }

  const clearPending = () => {
    armed = null;
    buildingPlan = null;
    d.onBuildingPreview?.(null);
    run.points.length = 0;
    lift.pts.length = 0;
    lift.bend = false;
    stationPlan = null;
    gradeA = null;
    runPlan = null;
    liftPlan = null;
    gradePlan = null;
    overlays.showRun(null, []);
    overlays.showLift(null);
    overlays.showGrade(null);
  };

  /** Finish a brush stroke and pay for the earth it moved. */
  function endStroke(): void {
    lastVolume = resort.strokeVolume();
    resort.endStroke();
    painting = false;
    if (lastVolume > 0.5) charge(Math.round(lastVolume * EARTH_COST));
    dirty = true;
  }

  function setTool(t: ToolId): void {
    // on a mountain that nobody can reach yet, the first house to build is the car park
    if (t === 'building' && !resort.hasArrival) building.kind = 'parking';
    else if (t === 'building' && building.kind === 'parking' && resort.hasArrival && building.moving < 0) building.kind = 'hut';
    armed = null;
    if (painting) endStroke();
    clearPending();
    tool = t;
    building.turn = 0;
    building.moving = -1;
    lift.station = -1;
    lift.leg = false;
    if (t !== 'inspect') selected = null;
    // a brush paints with the left button, so the camera must not pan on it
    controls.enablePan = !BRUSHES.includes(t);
    dom.style.cursor = t === 'inspect' ? '' : 'crosshair';
    ui.setTool(t);
    dirty = true;
  }

  /** Drop what is half done; failing that, put the tool down; failing that, let go of what is picked. False when there was nothing. */
  function cancel(): boolean {
    if (run.points.length || lift.pts.length || gradeA) {
      clearPending();
      dirty = true;
      return true;
    }
    if (tool !== 'inspect') {
      setTool('inspect');
      return true;
    }
    if (!selected) return false;
    selected = null;
    dirty = true;
    return true;
  }

  function setMap(id: string): void {
    mapMode = mapMode === id ? '' : id;
    if (mapMode) lastMap = mapMode;
    ui.setMap(mapMode, mapMode === 'snow' ? d.snow?.note() : mapMode === 'danger' ? d.danger?.note() : mapMode === 'wishes' ? d.wishes?.note() : '');
    noteAt = performance.now() + 1500;
  }

  function undo(): void {
    const label = resort.undo();
    if (label) {
      const m = resort.undoneMoney;
      let note = '';
      if (eco && m > 0) {
        // the same day the builders have hardly started: all of it comes back. Later, only what can be sold on.
        const fresh = resort.undoneStamp === today();
        const back = fresh ? m : resort.undoneSolid ? Math.round(m * SALVAGE) : 0;
        if (back > 0) eco.refund(back, !fresh);
        note = fresh ? `: ${money(back)} back` : back > 0 ? `: built days ago, so only ${money(back)} came back` : ': built days ago, so the money is spent';
      } else if (eco && m < 0) {
        eco.unsell(-m);
        note = `: ${money(-m)} of salvage handed back`;
      }
      ui.toast(`Undid: ${label}${note}`);
    }
    dirty = true;
  }

  function demolish(): void {
    if (!selected) return;
    let back = 0;
    let name = '';
    if (selected.kind === 'run') {
      const r = resort.pathById(selected.id);
      name = r?.name ?? '';
      if (r?.trail) resort.removeTrail(selected.id);
      else resort.removeRun(selected.id);
    } else if (selected.kind === 'lift') {
      const l = resort.lifts.find((x) => x.id === selected!.id);
      if (l) {
        name = l.name;
        back = l.cost * SALVAGE;
        for (const a of l.addons) back += resort.addonCost(l, a) * SALVAGE;
      }
      resort.removeLift(selected.id);
    } else {
      const b = resort.buildings.find((x) => x.id === selected!.id);
      if (b) {
        name = b.name;
        back = (b.cost + (b.extras ?? []).reduce((a, x) => a + extraCost(b.kind, x), 0)) * SALVAGE;
      }
      resort.removeBuilding(selected.id);
    }
    if (eco && back > 0) {
      back = Math.round(back);
      eco.refund(back, true);
      resort.tagMoney(-back, today());
      ui.toast(`${name} removed: ${money(back)} recovered from what could be sold`);
    } else if (name) ui.toast(`${name} removed`);
    selected = null;
    dirty = true;
  }

  function finishRun(): void {
    if (run.points.length < 4) {
      ui.toast('Place at least two points');
      return;
    }
    if (run.trail) {
      const tp = resort.planTrail(run.points, run.track);
      if (tp.issues.length) {
        ui.toast(tp.issues[0]);
        return;
      }
      // (a trail made for bikes is shaped for them as it is cut; a cross-country track is a footpath when the snow has gone)
      const use: SummerUse = run.track ? 'walk' : run.use;
      const fit = use === 'walk' ? 0 : Math.max(500, Math.round((tp.length * BIKE_FIT_PER_M) / 100) * 100);
      if (!afford(tp.cost + fit)) return;
      const made = resort.addTrail(tp, { use });
      charge(tp.cost + fit);
      const met = [...new Set(resort.linksOf(made, made.id, allPaths()).map((l) => l.run.name))];
      ui.toast(`${made.name} is open: a ${made.track ? 'cross-country track' : SUMMER_USE_LABEL[made.summerUse].toLowerCase()}, ${metres(made.length)}${met.length ? `, joined to ${met.join(' and ')}` : ''}${eco ? ` · ${money(tp.cost + fit)}` : ''}${resort.summer ? '' : '. It is walked in summer; in winter it lies under the snow'}`);
      clearPending();
      dirty = true;
      return;
    }
    const plan = resort.planRun(run.points, run.width);
    if (plan.issues.length) {
      ui.toast(plan.issues[0]);
      return;
    }
    if (!afford(plan.cost + (run.bench ? resort.benchEstimate(plan).cost : 0))) return;
    const built = resort.addRun(plan, { smooth: run.smooth, bench: run.bench });
    charge(built.cost);
    const met = [...new Set(resort.linksOf(built, built.id).map((l) => l.run.name))];
    ui.toast(`${built.name} is open: ${built.difficulty}, ${metres(built.length)}${met.length ? `, linked to ${met.join(' and ')}` : ''}${eco ? ` · ${money(built.cost)}` : ''}`);
    clearPending();
    dirty = true;
  }

  function click(): void {
    if (!hover.ok) {
      if (offLand && tool !== 'inspect') ui.toast('That is beyond your land: the dashed line marks its edge');
      return;
    }
    const p = { x: hover.x, z: hover.z };
    if (tool === 'inspect') {
      const lift = resort.liftAt(p.x, p.z);
      const house = lift ? null : resort.buildingAt(p.x, p.z);
      const hit = lift ?? house ?? resort.pathAt(p.x, p.z);
      selected = hit ? { kind: lift ? 'lift' : house ? 'building' : 'run', id: hit.id } : null;
      if (!hit) {
        const note = d.insight?.houseNote?.(p.x, p.z);
        if (note) ui.toast(note);
      }
    } else if (tool === 'building' && building.moving >= 0) {
      const old = resort.buildings.find((b) => b.id === building.moving);
      const plan = planHouse(p.x, p.z);
      const cost = resort.moveCost(building.kind) + (plan.drive ? driveCharge(plan.drive) : 0);
      if (!old) setTool('inspect');
      else if (plan.issues.length) ui.toast(plan.issues[0]);
      else if (afford(cost)) {
        const moved = resort.moveBuilding(old.id, plan);
        if (moved) {
          charge(cost);
          ui.toast(`${moved.name} moved for ${money(cost)}`);
          setTool('inspect');
          selected = { kind: 'building', id: moved.id };
        }
      }
    } else if (tool === 'building') {
      const plan = planHouse(p.x, p.z);
      if (plan.issues.length) ui.toast(plan.issues[0]);
      else if (afford(plan.cost)) {
        const built = resort.addBuilding(plan);
        charge(built.cost);
        const t = BUILDING_TYPES[built.kind];
        ui.toast(
          servesGuests(t) || t.role === 'beds'
            ? `${built.name} is open: ${t.places} ${t.role === 'beds' ? 'beds' : 'seats'}, supplied by ${built.supplier}`
            : built.kind === 'parking'
              ? resort.waysIn()[0].building === built
                ? `${built.name} is open: the resort begins here. Visitors will come once a lift and a run start from it`
                : `${built.name} is open: a way in of its own. Whoever parks here starts and ends the day here`
              : built.kind === 'patrol'
              ? `${built.name} is manned: help reaches every run within ${Math.round(resort.slowestRescue().minutes)} minutes`
              : built.kind === 'garage'
                ? `${built.name} is ready: the snowcats near it start the night beside the runs`
                : built.kind === 'workshop'
                  ? `${built.name} is at work: the lifts cost a third less to keep up`
                  : built.kind === 'blast'
                    ? `${built.name} is manned: the team shoots the slopes over the resort at dawn, and again through a snowfall`
                    : `${built.name} is open`,
        );
        // look at what was just built, with its switches
        setTool('inspect');
        selected = { kind: 'building', id: built.id };
      }
    } else if (tool === 'run') {
      const now = performance.now();
      const twice = now - lastClickT < 380 && Math.hypot(pointer.x - lastClickX, pointer.y - lastClickY) < 12;
      lastClickT = now;
      lastClickX = pointer.x;
      lastClickY = pointer.y;
      // the first click of a double-click has already placed the last point
      if (twice && run.points.length >= 4) finishRun();
      else if (run.points.length < 190) run.points.push(p.x, p.z);
    } else if (tool === 'lift' && lift.station >= 0) {
      const l = stationOf();
      if (!l) return void setTool('inspect');
      const sp = planOn(l, p.x, p.z);
      if (sp.plan.issues.length) ui.toast(sp.plan.issues[0]);
      else if (afford(sp.cost)) {
        const longer = sp.plan.length - l.length;
        const built = sp.leg ? resort.addLeg(l.id, p.x, p.z) : resort.addStation(l.id, p.x, p.z);
        if (built) {
          charge(sp.cost);
          ui.toast(sp.leg ? `${built.name} has a new leg, ${metres(longer)} longer: its old ${sp.leg === 'top' ? 'top' : 'valley'} station is a station on the way now${eco ? ` · ${money(sp.cost)}` : ''}` : `${built.name} has a mid-station: people get on and off there${eco ? ` · ${money(sp.cost)}` : ''}`);
          setTool('inspect');
          selected = { kind: 'lift', id: built.id };
        }
      }
    } else if (tool === 'lift') {
      const t = LIFT_TYPES[lift.type];
      // Shift, or the panel's switch, makes this click a mid-station and the line carries on
      const bend = lift.pts.length >= 1 && lift.bend !== free && lift.pts.length - 1 < t.maxBends;
      if (!lift.pts.length) lift.pts.push(p);
      else if (bend) {
        const plan = resort.planLift(lift.type, [...lift.pts, p], true);
        const sharp = plan.issues.find((x) => x.includes('sharply') || x.includes('close together'));
        if (sharp) ui.toast(sharp);
        else lift.pts.push(p);
        lift.bend = false;
      } else {
        const plan = resort.planLift(lift.type, [...lift.pts, p], lift.pts.length > 1, true);
        if (plan.issues.length) ui.toast(plan.issues[0]);
        else if (afford(plan.cost)) {
          const built = resort.addLift(plan);
          charge(built.cost);
          ui.toast(`${built.name} is running: ${metres(built.length)}, ${built.capacity.toLocaleString('en')} people an hour${eco ? ` · ${money(built.cost)}` : ''}`);
          clearPending();
        }
      }
    } else if (tool === 'grade') {
      if (!gradeA) gradeA = p;
      else {
        const plan = resort.planGrade(gradeA, p, gradeWidth / 2);
        if (plan.issues.length) ui.toast(plan.issues[0]);
        else if (afford(plan.cost)) {
          resort.applyGrade(plan);
          if (plan.cells.length) charge(plan.cost);
          ui.toast(`Ramp graded: ${cubic(plan.cut + plan.fill)} moved${eco ? ` · ${money(plan.cost)}` : ''}`);
          clearPending();
        }
      }
    }
    dirty = true;
  }

  // ── input ──
  dom.addEventListener('pointerdown', (e) => {
    pointer.down = e.button === 0;
    pointer.downX = e.clientX;
    pointer.downY = e.clientY;
    pointer.downT = performance.now();
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    pointer.inside = true;
    if (e.button === 0 && BRUSHES.includes(tool) && pickGround(e.clientX, e.clientY, hover)) {
      if (eco && eco.spendable < 2000) {
        ui.toast(eco.refusal(2000) || 'There is no money for earthworks');
        return;
      }
      hover.ok = true;
      painting = true;
      levelTo = world.heightAt(hover.x, hover.z);
      resort.beginStroke(BRUSH_TITLE[tool]);
      dom.setPointerCapture(e.pointerId);
    }
  });
  dom.addEventListener('pointermove', (e) => {
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    pointer.inside = true;
    free = e.shiftKey;
    if (armed && e.pointerType === 'mouse') {
      armed = null;
      dirty = true;
    }
  });
  dom.addEventListener('pointerleave', () => {
    if (!painting) pointer.inside = false;
  });
  addEventListener('pointerup', (e) => {
    if (painting) {
      endStroke();
    } else if (pointer.down && e.button === 0 && e.target === dom && Math.hypot(e.clientX - pointer.downX, e.clientY - pointer.downY) < 6 && performance.now() - pointer.downT < 450) {
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      free = e.shiftKey;
      hover.ok = aim(e.clientX, e.clientY);
      const shown = tool === 'building' ? buildingPlan : tool === 'lift' ? liftPlan : tool === 'grade' ? gradePlan : null;
      // a second tap on the same spot builds what was shown; if that could not be built, the tap is a new try
      const again = armed && !!shown && !shown.issues.length && Math.hypot(e.clientX - armed.sx, e.clientY - armed.sy) < 30;
      if (e.pointerType === 'touch' && wantsConfirm() && !again) {
        // show what would be built here and what it costs; nothing is spent yet
        armed = hover.ok ? { sx: e.clientX, sy: e.clientY, x: hover.x, z: hover.z } : null;
        armedTell = !!armed;
        dirty = true;
      } else {
        if (again && armed) {
          // the spot that was shown, not wherever the second tap happened to land
          hover.x = armed.x;
          hover.z = armed.z;
          hover.ok = true;
        }
        armed = null;
        click();
      }
    }
    pointer.down = false;
  });

  addEventListener('keyup', (e) => {
    if (e.key === 'Shift') free = false;
  });
  onEscape(2, cancel);
  addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement) return;
    if (e.key === 'Shift') free = true;
    const k = e.key.toLowerCase();
    if ((e.metaKey || e.ctrlKey) && k === 'z') {
      undo();
      e.preventDefault();
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (k === 'enter' && tool === 'run') finishRun();
    else if (k === 'backspace' && tool === 'run') {
      run.points.length = Math.max(0, run.points.length - 2);
      dirty = true;
    } else if (k === 'delete' && selected && tool === 'inspect') demolish();
    else if (k === 'v') setTool('inspect');
    else if (k === 'r') setTool('run');
    else if (k === 'h') setTool('building');
    else if (k === 'l' || k === 'c' || k === 'g') {
      if (k === 'c') lift.type = 'chair4';
      if (k === 'g') lift.type = 'gondola';
      setTool('lift');
    } else if (k === 'b' && tool === 'lift' && lift.station < 0) {
      lift.bend = !lift.bend;
      dirty = true;
    } else if (k === 'backspace' && tool === 'lift' && lift.station < 0) {
      lift.pts.pop();
      dirty = true;
    } else if (k === 'm') setMap(mapMode || lastMap);
    else if (MAPS.some((m) => m.key === k)) setMap(MAPS.find((m) => m.key === k)!.id);
    else if (k === 'z') undo();
    else if (k === '[' || k === ']') {
      const s = k === ']' ? 1 : -1;
      if (tool === 'run' && run.trail) void 0;
      else if (tool === 'run') run.width = Math.min(RUN_WIDTH_MAX, Math.max(RUN_WIDTH_MIN, run.width + s * 4));
      else if (tool === 'building') building.turn = ((building.turn + (s * Math.PI) / 12 + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      else if (tool === 'grade') gradeWidth = Math.min(80, Math.max(12, gradeWidth + s * 4));
      else brush.radius = Math.min(140, Math.max(16, brush.radius + s * 8));
      dirty = true;
    }
  });

  resort.on((e) => {
    if (e.kind === 'runs' || e.kind === 'lifts' || e.kind === 'history' || e.kind === 'status' || e.kind === 'buildings') dirty = true;
  });

  // ── panel ──
  const runStats = (p: RunPlan): [string, string][] => [
    ['Length', metres(p.length)],
    ['Drop', metres(p.drop)],
    ['Average', percent(p.avgGrade)],
    ['Steepest pitch', percent(p.maxGrade)],
  ];
  const liftStats = (p: LiftPlan): [string, string][] => [
    ['Length', metres(p.length)],
    ['Climb', metres(p.rise)],
    ['Ride', clock(p.rideTime)],
    ['Capacity', `${p.capacity.toLocaleString('en')} / h`],
    ['Towers', p.towers.length ? `${p.towers.length}, ${Math.round(p.towers.reduce((a, b) => Math.min(a, b.height), 99))} to ${Math.round(p.towers.reduce((a, b) => Math.max(a, b.height), 0))} m` : '–'],
  ];
  const STATUS: Record<Lift['status'], string> = { running: 'Running', wind: 'Stopped by wind', closed: 'Switched off' };

  const KIND_CONTROL = (): CardControl => ({
    id: 'runKind',
    label: 'Lay',
    first: true,
    kind: 'choice',
    value: run.track ? 'track' : run.trail ? 'trail' : 'run',
    options: [
      { value: 'run', label: 'Ski run' },
      { value: 'trail', label: 'Trail', title: 'A summer trail: a footpath, a bike trail, or both' },
      { value: 'track', label: 'Ski track', title: 'A cross-country track on gentle ground: tracks are set on it while snow lies there, and it is a footpath the rest of the year' },
    ],
  });
  const model = (): CardModel => {
    if (tool === 'run' && run.track) {
      const placed = run.points.length / 2;
      const p = runPlan;
      // out and back at a steady stride
      const mins = p ? Math.round((p.length * 2) / 3 / 60) : 0;
      const m: CardModel = {
        title: 'New cross-country track',
        hint: snapRun
          ? `On ${snapRun.name}: click to join the track to it here. Hold Shift to place the point freely.`
          : placed === 0
            ? 'Click where the track starts: in the village, by a car park, or on another trail. Keep to gentle ground: the valley floor, a level meadow, a shelf along the hillside.'
            : 'Keep clicking to shape the track: along the valley, round a meadow, past a hut. Double-click or press Enter to build it.',
        stats: p
          ? [['Length', metres(p.length)], [p.drop >= 0 ? 'Falls' : 'Climbs', metres(Math.abs(p.drop))], ['Steepest stretch', percent(p.maxGrade)], ['Out and back in about', `${mins} min`], ['Setting the tracks', `${money(p.length * TRACK_SET_PER_M)} a day`], ['Estimated cost', money(p.cost)]]
          : [['Length', '–'], ['Climbs', '–'], ['Steepest stretch', '–'], ['Out and back in about', '–'], ['Setting the tracks', '–'], ['Estimated cost', '–']],
        strip: p ? trailStrip(p) : undefined,
        issues: p?.issues,
        notes: p?.notes,
        info: [
          ...(p ? resort.linksOf(p, -1, allPaths()).map((l) => (l.kind === 'cross' ? `Crosses ${l.run.name}: people can turn onto it there` : `${l.kind === 'start' ? 'Starts' : 'Ends'} on ${l.run.name}`)).filter((t, i, all) => all.indexOf(t) === i) : []),
          `A cross-country track: while ${TRACK_SNOW} cm of snow lie along it, two pairs of tracks are set in it each morning, and people come for it who never ride a lift. They buy a track pass (€ ${TRACK_PASS}), ski out along it and back, and stop at a hut that stands beside it. The longer it is, the more come; it is graded by its steepest stretch (up to ${Math.round(TRACK_LIMITS[0] * 100)} % easy, ${Math.round(TRACK_LIMITS[1] * 100)} % middling, ${Math.round(TRACK_LIMITS[2] * 100)} % hard), and may nowhere be steeper than ${Math.round(TRACK_STEEPEST * 100)} %. When the snow has gone it is a footpath.`,
        ],
        controls: [KIND_CONTROL()],
        actions: [
          { id: 'build', label: 'Build track', primary: true, disabled: placed < 2 },
          { id: 'back', label: 'Undo point', disabled: placed === 0 },
          { id: 'cancel', label: 'Cancel' },
        ],
      };
      if (p) m.badge = p.cls;
      return m;
    }
    if (tool === 'run' && run.trail) {
      const placed = run.points.length / 2;
      const p = runPlan;
      const fit = p && run.use !== 'walk' ? Math.max(500, Math.round((p.length * BIKE_FIT_PER_M) / 100) * 100) : 0;
      // about an hour for four kilometres on the level, and longer by the climb
      const mins = p ? Math.round(p.length / 75 + Math.max(0, -p.drop) / 9) : 0;
      const m: CardModel = {
        title: 'New summer trail',
        hint: snapRun
          ? `On ${snapRun.name}: click to join the trail to it here. Hold Shift to place the point freely.`
          : placed === 0
            ? 'Click where the trail starts: at a lift station, on a run or another trail, by a hut, or in the village. It lies on the ground as it is and may climb or fall.'
            : 'Keep clicking to shape the path: to a view, a hut, the village, another trail. Double-click or press Enter to build it.',
        stats: p
          ? [['Length', metres(p.length)], [p.drop >= 0 ? 'Falls' : 'Climbs', metres(Math.abs(p.drop))], ['Steepest stretch', percent(p.maxGrade)], ['A walk of about', `${mins} min`], ['Estimated cost', money(p.cost + fit)]]
          : [['Length', '–'], ['Climbs', '–'], ['Steepest stretch', '–'], ['A walk of about', '–'], ['Estimated cost', '–']],
        strip: p ? trailStrip(p) : undefined,
        issues: p?.issues,
        notes: p?.notes,
        info: [
          ...(p ? resort.linksOf(p, -1, allPaths()).map((l) => (l.kind === 'cross' ? `Crosses ${l.run.name}: people can turn onto it there` : `${l.kind === 'start' ? 'Starts' : 'Ends'} on ${l.run.name}`)).filter((t, i, all) => all.indexOf(t) === i) : []),
          run.use === 'walk'
            ? 'A footpath: walked both ways in summer, by people who came up on a lift or out of the village. One that ends at a fine view, a hut or the old village is somewhere to walk to. In winter it lies under the snow.'
            : run.use === 'bike'
              ? 'A bike trail: ridden downhill only, by people who bring a bike up on a chairlift or gondola and pay the bike pass. Walkers keep off it.'
              : 'For walkers and bikes: the path is wider, the bikes keep their own line down it, and both kinds of visitor come.',
        ],
        controls: [KIND_CONTROL(), { id: 'trailUse', label: 'For', kind: 'choice', value: run.use === 'rest' ? 'walk' : run.use, options: [{ value: 'walk', label: 'Walkers' }, { value: 'bike', label: 'Bikes' }, { value: 'both', label: 'Both' }] }],
        actions: [
          { id: 'build', label: 'Build trail', primary: true, disabled: placed < 2 },
          { id: 'back', label: 'Undo point', disabled: placed === 0 },
          { id: 'cancel', label: 'Cancel' },
        ],
      };
      if (p) m.badge = p.cls;
      return m;
    }
    if (tool === 'run') {
      const placed = run.points.length / 2;
      const p = runPlan;
      const m: CardModel = {
        title: 'New run',
        hint: snapRun
          ? `On ${snapRun.name}: click to join it here, or carry on past it to cross. Hold Shift to place the point freely.`
          : placed === 0
            ? 'Click on the mountain where the run starts. It lies on the ground exactly as it is; press M to see how steep the ground is.'
            : 'Keep clicking to shape the line. Double-click or press Enter to build it.',
        stats: p ? [...runStats(p), ['Forest to fell', `${(p.forestArea / 10000).toFixed(1)} ha`], ...(benchPlan ? ([['To cut in', benchPlan.length ? `${metres(benchPlan.length)} · ${cubic(benchPlan.volume)}` : 'nothing: it lies well']] as [string, string][]) : []), ['Estimated cost', money(p.cost + (benchPlan?.cost ?? 0))]] : [['Length', '–'], ['Drop', '–'], ['Average', '–'], ['Steepest pitch', '–'], ['Forest to fell', '–'], ['Estimated cost', '–']],
        strip: p ? p.steep : undefined,
        issues: p?.issues,
        notes: p?.notes,
        info: [...(p ? linkLines(resort.linksOf(p)) : []), run.bench ? `Cut in: where the hillside tilts across the run a bench is cut for it, uphill side out, downhill side filled. Stretches that lie well are only smoothed.${benchPlan && benchPlan.cost > 60_000 ? ' That is a lot of earth: a narrower run, or a line that turns more downhill, needs a smaller bench.' : ''}` : run.smooth ? 'Smoothed: small bumps under the run are eased; the shape of the hill stays.' : 'As it lies: only the trees are felled. The cheapest, and what the hill gives is what skiers get.'],
        controls: [
          KIND_CONTROL(),
          { id: 'width', label: 'Width', kind: 'range', min: RUN_WIDTH_MIN, max: RUN_WIDTH_MAX, step: 2, value: run.width, unit: ' m' },
          { id: 'surface', label: 'Ground', kind: 'choice', value: run.bench ? 'cut' : run.smooth ? 'smooth' : 'asis', options: [{ value: 'asis', label: 'As it lies' }, { value: 'smooth', label: 'Smoothed' }, { value: 'cut', label: 'Cut in' }] },
        ],
        actions: [
          { id: 'build', label: 'Build run', primary: true, disabled: placed < 2 },
          { id: 'back', label: 'Undo point', disabled: placed === 0 },
          { id: 'cancel', label: 'Cancel' },
        ],
      };
      if (p) m.badge = p.cls;
      return m;
    }
    if (tool === 'lift' && lift.station >= 0) {
      const l = stationOf();
      const sp = stationPlan;
      const t = LIFT_TYPES[lift.type];
      if (lift.leg) {
        return {
          title: `New leg on ${l?.name ?? 'the lift'}`,
          hint: 'Click where the lift should end now. The line carries on from its top station, or back from its valley station, whichever the new end is nearer; the old end becomes a station on the way, where people get on and off.',
          stats: sp
            ? [['Carries on from', sp.leg === 'top' ? 'the top station' : 'the valley station'], ['Length', `${metres(sp.plan.length)}, ${metres(sp.plan.length - (l?.length ?? 0))} of it new`], ['Climb', metres(sp.plan.rise)], ['Ride', clock(sp.plan.rideTime)], ['Towers', String(sp.plan.towers.length)], ['Estimated cost', money(sp.cost)]]
            : [['Stations on the way', `${(l?.stations.length ?? 2) - 2} of ${t.maxBends}`], ['Longest line', metres(t.maxLength)]],
          issues: sp?.plan.issues,
          info: [`The lift keeps its name, what is fitted to it and its settings. ${l && runsInParts({ type: l.type, stations: [...l.stations, 0] }) ? 'On a gondola each leg can be shut by itself, and stands still for wind by itself.' : 'People ride from any station to any other.'} It stands still while it is rebuilt: people on it are set down first.`],
          actions: [...(armed && sp && !sp.plan.issues.length ? [{ id: 'confirm', label: `Build · ${money(sp.cost)}`, primary: true }] : []), { id: 'cancel', label: 'Cancel' }],
        };
      }
      return {
        title: `Mid-station on ${l?.name ?? 'the lift'}`,
        hint: 'Click where people should be able to get on and off. On the line, the lift runs straight through the new station; to one side of it, the line bends there.',
        stats: sp
          ? [['Where', sp.straight ? 'On the line: straight through' : 'Beside the line: it bends here'], ['Length', metres(sp.plan.length)], ['Ride', clock(sp.plan.rideTime)], ['Towers', String(sp.plan.towers.length)], ['Estimated cost', money(sp.cost)]]
          : [['Mid-stations', `${(l?.stations.length ?? 2) - 2} of ${t.maxBends}`], ['A station costs from', money(Math.round((t.costStation * 0.55 * 1.15) / 1000) * 1000)]],
        issues: sp?.plan.issues,
        info: ['People ride from any station to any station above it, and down again. A mid-station lets a run end or start half-way up, and keeps the top open when the valley is bare or the summit is in wind.'],
        actions: [...(armed && sp && !sp.plan.issues.length ? [{ id: 'confirm', label: `Build · ${money(sp.cost)}`, primary: true }] : []), { id: 'cancel', label: 'Cancel' }],
      };
    }
    if (tool === 'lift') {
      const t = LIFT_TYPES[lift.type];
      const p = liftPlan;
      const placed = lift.pts.length;
      const canBend = placed >= 1 && placed - 1 < t.maxBends;
      const controls: CardControl[] = [{ id: 'liftType', label: 'Kind', first: true, kind: 'choice', value: lift.type, options: LIFT_ORDER.map((id) => ({ value: id, label: LIFT_TYPES[id].short })) }];
      if (canBend) controls.push({ id: 'next', label: 'Next click', kind: 'choice', value: lift.bend ? 'bend' : 'end', options: [{ value: 'end', label: 'Top station' }, { value: 'bend', label: 'Mid-station' }] });
      return {
        title: `New ${liftNoun(t)}`,
        hint:
          placed === 0
            ? `${t.about} Click where one station goes.`
            : lift.bend && canBend
              ? 'Click where the mid-station goes. People get on and off there, and the line carries on: straight, or turning by up to 70°.'
              : `Now click where the other station goes. Towers place themselves to keep the cable clear of the ground.${t.maxBends ? ' For a station part-way, where people get on and off and the line may bend, hold Shift and click.' : ''}`,
        stats: p
          ? [...liftStats(p), ['Wind stops it', days(p.windShut)], ['Estimated cost', money(p.cost)]]
          : [
              ['Line speed', `${t.speed} m/s`],
              ['Capacity', `${liftCapacity(t).toLocaleString('en')} / h`],
              ['Longest line', metres(t.maxLength)],
              ['Stops in wind over', `${t.windLimit} km/h`],
              ['Mid-stations', t.maxBends ? `up to ${t.maxBends}` : 'none'],
              ['Carries people down', t.down >= 1 ? 'yes' : t.down > 0 ? 'in every other seat' : 'no'],
              ['Extras', t.addons.length ? t.addons.map((a) => ADDONS[a].name.toLowerCase()).join(', ') : 'none'],
            ],
        issues: p?.issues,
        notes: p?.notes,
        controls,
        actions: [
          ...(armed && p && !p.issues.length ? [{ id: 'confirm', label: lift.bend ? 'Place mid-station' : `Build · ${money(p.cost)}`, primary: true }] : []),
          { id: 'backLift', label: 'Undo point', disabled: placed === 0 },
          { id: 'cancel', label: 'Cancel' },
        ],
      };
    }
    if (tool === 'building') {
      const t = BUILDING_TYPES[building.kind];
      const p = buildingPlan;
      const food = servesGuests(t);
      const ok = !!p && !p.issues.length;
      const beside = p ? (p.runId >= 0 ? resort.runs.find((r) => r.id === p.runId)?.name : p.liftId >= 0 ? resort.lifts.find((l) => l.id === p.liftId)?.name : null) : null;
      const group = BUILDING_GROUPS.find((g) => g.kinds.includes(building.kind)) ?? BUILDING_GROUPS[0];
      const where: Record<string, string> = {
        food: 'Click beside a run or by a lift station; its terrace will face down the hill.',
        beds: 'Click in or near the village, or by a valley station.',
        rink: 'Click on level ground in or near the village.',
        spa: 'Click in or near the village, or by a valley station.',
        view: 'Click within 200 m of a chairlift or gondola station high on the mountain; it reaches out the way the ground falls.',
        patrol: 'Click beside a run or by a lift station, high enough that the patrol can ski down to most of the mountain.',
        tickets: `Click within ${BASE_NEAR} m of the foot of a lift, a car park or the village: where people start the day.`,
        kinder: 'Click on a nearly level meadow by the village, a car park or the foot of a lift. A conveyor lift (the first kind in the lift tool) starting beside it makes it worth more.',
        meeting: `Click within ${BASE_NEAR} m of a lift station, or in the village.`,
        reservoir: 'Click on a level shelf or in a hollow, anywhere on your land: the pond is 50 m across.',
        depot: `Click within ${DEPOT_REACH} m of the runs it is to feed, on ground that is not too steep. Its snow lies on the stretches of run within that reach.`,
        staff: 'Click in or near the village, or by a valley station.',
        supply: 'Click by the valley road, within 250 m of the foot of a chairlift or gondola.',
        bridge: 'Click at the edge of a gully: it faces across the deepest hollow it can span from there (turn it yourself with [ and ]). The deck shown reaches to where the ground comes back up, 60 to 260 m away, and the hollow has to be deep for its width.',
        chapel: 'Click where the view is wide (the Views map, key 6), within reach of a chairlift or gondola station, a run or a summer trail.',
        igloo: 'Click beside a run or at a lift station, at least 200 m above the village.',
        garage: 'Click beside a run, close to the pistes that are a long way from the village.',
        workshop: 'Click in the village or by a lift station.',
        blast: `Click in the village, beside a run or by a lift station, within ${(BLAST_REACH / 1000).toFixed(1)} km of the slopes it is to shoot. The avalanche map (5) shows them.`,
        parking: 'Click where it should stand: the road is drawn as you point.',
        lido: 'Click on the shore of the lake: the beach is drawn up to the water\u2019s edge and turns to face it.',
        ropes: 'Click in the forest, near the village, a car park or a lift station.',
        coaster: 'Click at the foot of a hillside of 8 to 45%, near the village, a car park or a lift station. The station stands square to the hill; the rail shown climbs behind it and comes back in bends: keep it clear of runs and buildings.',
        zip: 'Click where the ground falls away, near the village or a lift station, and turn it ([ and ]) to face the drop. The wire shown runs 120 to 220 m out to its landing.',
        ferrata: 'Click at the foot of a rock face (black on the Slope map), within reach of a lift station, a run or a trail. The route shown goes up the steepest rock within 110 m.',
        launch: 'Click high on the mountain, within 300 m of a chairlift or gondola station, facing down the slope.',
      };
      const life = t.draw ? ([['Fills your beds', `+${Math.round(t.draw * 100)}%`]] as [string, string][]) : [];
      const stats: [string, string][] = food
        ? [['Seats', String(t.places)], ['A guest spends', `€ ${t.spend}`], ['Wages a day', money(t.staffPerDay)], ...life, ['Supplied by', ok ? p!.supplier : '–'], ['Beside', ok ? (beside ?? '–') : '–'], ['Cost', money(t.cost)]]
        : t.role === 'beds'
          ? [['Beds', String(t.places)], ['A night', `€ ${t.spend}`], ['Wages a day', money(t.staffPerDay)], ['Supplied by', ok ? p!.supplier : '–'], ['Ski to the door', ok ? (p!.skiIn ? 'yes' : 'no') : '–'], ['Cost', money(t.cost)]]
          : t.role === 'fun'
            ? [['Room for', `${t.places} a day`], [building.kind === 'view' ? 'Ride and entry' : 'Entry', `€ ${t.spend}`], ['Wages a day', money(t.staffPerDay)], ...life, ['Cost', money(t.cost)]]
            : building.kind === 'parking'
              ? [['Visitors arrive', 'here'], ['Room for', `${resort.world.arrival === 'carpark' && !resort.buildings.some((x) => x.kind === 'parking' && x.id !== building.moving) ? PARKING_MAIN : PARKING_MORE} day visitors`], ['Wages a day', money(t.staffPerDay)], ...(ok && p!.drive ? ([['Road in', `${metres(p!.drive.length)}${p!.drive.hairpins ? `, ${p!.drive.hairpins} hairpin${p!.drive.hairpins > 1 ? 's' : ''}` : ''}`], ['Upkeep a day', money(p!.cost * 0.0006)]] as [string, string][]) : []), ['Cost', ok ? (p!.cost > t.cost ? `${money(p!.cost)} (lot ${money(t.cost)}${p!.drive && driveCharge(p!.drive) ? `, road ${money(driveCharge(p!.drive))}` : ''}${p!.cost - t.cost - (p!.drive ? driveCharge(p!.drive) : 0) > 0 ? `, terrace ${money(p!.cost - t.cost - (p!.drive ? driveCharge(p!.drive) : 0))}` : ''})` : money(p!.cost)) : `from ${money(t.cost)}`]]
              : building.kind === 'tickets' || building.kind === 'meeting' || building.kind === 'staff' || building.kind === 'supply' || building.kind === 'reservoir' || building.kind === 'depot'
              ? [...(t.staffPerDay ? ([['Wages a day', money(t.staffPerDay)]] as [string, string][]) : []), ['Upkeep a day', money(t.cost * 0.0006)], ['Cost', money(t.cost)]]
              : building.kind === 'patrol'
              ? [['Longest wait now', `${Math.round(resort.slowestRescue().minutes)} min`], ['Helicopter after', `${HELICOPTER_AFTER} min`], ['Wages a day', money(t.staffPerDay)], ['Cost', money(t.cost)]]
              : building.kind === 'garage'
                ? [['Lost to driving now', `${resort.groomTravel().toFixed(1)} ha a night`], ['Upkeep a day', money(t.cost * 0.0006)], ['Cost', money(t.cost)]]
                : building.kind === 'blast'
                  ? [['Paths over the resort', String(overResort().length)], ['Within reach from here', ok ? String(overResort().filter((q) => Math.hypot(q.x - p!.x, q.z - p!.z) <= BLAST_REACH).length) : '–'], ['Shots a round', `up to ${BLAST_SHOTS}`], ['A shot', `€ ${SHOT_COST}`], ['Wages a day', money(t.staffPerDay)], ['Cost', money(t.cost)]]
                  : [['Lift upkeep now', `${money((eco?.liftUpkeep ?? 0))} a day`], ['It would save', `${money(resort.hasWorkshop ? 0 : (eco?.liftUpkeep ?? 0) * WORKSHOP_SAVING)} a day`], ['Wages a day', money(t.staffPerDay)], ['Cost', money(t.cost)]];
      const turning: CardAction[] = [{ id: 'turnLeft', label: '↺ Turn' }, { id: 'turnRight', label: 'Turn ↻' }];
      const mover = building.moving >= 0 ? resort.buildings.find((b) => b.id === building.moving) : null;
      if (mover) {
        // (a car park that moves gets a new road in, and that is paid for like the first)
        const cost = resort.moveCost(mover.kind) + (p?.drive ? driveCharge(p.drive) : 0);
        return {
          title: `Move ${mover.name}`,
          hint: `Click where it should stand. It keeps its name, its prices and its switch. ${where[food ? 'food' : t.role === 'beds' ? 'beds' : building.kind]} The Turn buttons, or [ and ], turn it.`,
          stats: [['Moving costs', money(cost)], ...(food || t.role === 'beds' ? ([['Supplied by', ok ? p!.supplier : '–'], ['Beside', ok ? (beside ?? '–') : '–']] as [string, string][]) : [])],
          issues: p?.issues,
          notes: p?.notes,
          actions: [...(armed && p && !p.issues.length ? [{ id: 'confirm', label: `Move here · ${money(cost)}`, primary: true }] : []), ...turning, { id: 'cancel', label: 'Cancel' }],
        };
      }
      return {
        title: `New ${t.name.toLowerCase()}`,
        hint: `${t.blurb} ${where[food ? 'food' : t.role === 'beds' ? 'beds' : building.kind]} The Turn buttons, or [ and ], turn it.`,
        stats,
        issues: p?.issues,
        notes: p?.notes,
        controls: [
          { id: 'buildingGroup', label: 'For', first: true, kind: 'choice', value: group.id, options: BUILDING_GROUPS.map((g) => ({ value: g.id, label: g.label })) },
          { id: 'buildingKind', label: 'Kind', first: true, kind: 'choice', value: building.kind, options: group.kinds.map((id) => ({ value: id, label: BUILDING_TYPES[id].short })) },
        ],
        actions: [...(armed && p && !p.issues.length ? [{ id: 'confirm', label: `Build here · ${money(p.cost)}`, primary: true }] : []), ...turning, { id: 'cancel', label: 'Cancel' }],
      };
    }
    if (BRUSHES.includes(tool)) {
      return {
        title: BRUSH_TITLE[tool],
        hint: `Drag on the mountain. Every cubic metre moved costs € ${EARTH_COST.toFixed(2)}. Trees on reworked ground are felled. The village, the lake and buildings cannot be reshaped.`,
        stats: [
          ['Earth moved', cubic(painting ? resort.strokeVolume() : lastVolume)],
          ['Cost', money((painting ? resort.strokeVolume() : lastVolume) * EARTH_COST)],
        ],
        controls: [
          { id: 'radius', label: 'Size', kind: 'range', min: 16, max: 140, step: 4, value: brush.radius, unit: ' m' },
          { id: 'strength', label: 'Strength', kind: 'range', min: 10, max: 100, step: 5, value: brush.strength, unit: ' %' },
        ],
      };
    }
    if (tool === 'grade') {
      const p = gradePlan;
      return {
        title: 'Grade a ramp',
        hint: gradeA ? 'Click where the ramp ends. Orange is cut away, blue is filled in.' : 'Cuts an even ramp between two points: the way to make a road or a bench across a steep slope. Click where it starts.',
        stats: p ? [['Length', metres(p.length)], ['Gradient', percent(p.grade)], ['Cut', cubic(p.cut)], ['Fill', cubic(p.fill)], ['Estimated cost', money(p.cost)]] : [['Length', '–'], ['Gradient', '–'], ['Cut', '–'], ['Fill', '–'], ['Estimated cost', '–']],
        issues: p?.issues,
        controls: [{ id: 'gradeWidth', label: 'Width', kind: 'range', min: 12, max: 80, step: 2, value: gradeWidth, unit: ' m' }],
        actions: [...(armed && p && !p.issues.length ? [{ id: 'confirm', label: `Grade · ${money(p.cost)}`, primary: true }] : []), { id: 'cancel', label: 'Cancel' }],
      };
    }
    // looking around
    if (selected?.kind === 'run') {
      const r = resort.pathById(selected.id);
      if (r && r.trail) {
        if (staged && (staged.what !== 'bikes' || staged.id !== r.id)) staged = null;
        const bikes = staged?.what === 'bikes' ? staged : null;
        const use = bikes ? bikes.use : r.summerUse;
        const info: string[] = [];
        for (const l of resort.linksOf(r, r.id, resort.summerPaths())) {
          const t = l.kind === 'cross' ? `Crosses ${l.run.name}: people turn onto it there` : `${l.kind === 'start' ? 'Starts' : 'Ends'} on ${l.run.name}`;
          if (!info.includes(t)) info.push(t);
        }
        for (const o of resort.summerPaths()) {
          // (one line for each path it touches: what is said from this trail's side is not said again from the other's)
          if (o.id === r.id || info.some((t) => t.includes(o.name))) continue;
          for (const l of resort.linksOf(o, o.id, [r])) {
            const t = l.kind === 'cross' ? `Crosses ${o.name}: people turn onto it there` : `${o.name} ${l.kind === 'start' ? 'branches off it' : 'comes into it'}`;
            if (!info.includes(t)) info.push(t);
          }
        }
        info.push(
          r.summerUse === 'walk'
            ? 'A footpath: walked both ways, whenever it is open.'
            : r.summerUse === 'bike'
              ? 'A bike trail: ridden downhill, by people who bring a bike up on a lift and pay the bike pass, twice a walker\u2019s ticket. Walkers keep off it.'
              : 'For walkers and bikes: both come, and the bikes keep their own line down it.',
        );
        const perDay = r.length * (r.summerUse === 'walk' ? PATH_UPKEEP_PER_M : BIKE_UPKEEP_PER_M);
        const rolled = r.length * WINTER_PATH_PER_M;
        const snowy = r.white >= PATH_CLEAR;
        const setting = r.length * TRACK_SET_PER_M;
        if (r.track)
          info.push(
            `A cross-country track: on a morning when ${TRACK_SNOW} cm of snow lie along ${Math.round(TRACK_FROM * 100)} % of it, two pairs of tracks are set in it, for about ${money(setting)} a day, and people come to ski it for a track pass of € ${TRACK_PASS}. They ride no lift: they ski out along it and back, and stop at a hut beside it. It is given up again when less than ${Math.round(TRACK_UNTIL * 100)} % of it has the snow.${r.rule === 'path' ? ' Kept as a footpath, as it is now, no tracks are set: switch it back to "By rule" for them.' : ''}`,
          );
        // when it is open: by the snow on it, or kept open through the winter, or not at all
        info.push(
          r.rule === 'path'
            ? `Kept open in snow: a track is rolled along it each morning that snow lies on it, for about ${money(rolled)} a day, and people walk it in winter too.${r.summerUse === 'walk' ? '' : ' Bikes stay away while it is white.'}`
            : `Open when clear of snow: it rests while snow lies on more than ${Math.round(PATH_CLEAR * 100)}% of it, and opens by itself on the morning that has gone. Kept open in snow, a track is rolled along it for about ${money(rolled)} a day.`,
        );
        const today = r.closed
          ? 'Shut by you'
          : r.use === 'track'
            ? 'Open · tracks set this morning'
            : r.use !== 'path'
              ? r.track
                ? `Too little snow for tracks · ${Math.round((r.trackReady ?? 0) * 100)}% of it has ${TRACK_SNOW} cm`
                : `Under the snow · ${Math.round(r.white * 100)}% of it white`
              : snowy
                ? 'Open · a track rolled in the snow'
                : r.track
                  ? 'Open · a footpath until the snow comes'
                  : 'Open';
        return {
          title: r.name,
          badge: r.cls,
          strip: trailStrip(r),
          hint: r.track ? 'Cross-country track' : use === 'walk' ? 'Footpath' : use === 'bike' ? 'Bike trail' : 'Trail for walkers and bikes',
          state: { tint: STATE_HEX[runState(r, resort).key], text: today },
          main: 'runRule',
          keys: ['Skiing it now', 'Skiers today', 'Walking it now', 'Riding it now', 'On it now', 'Walkers today', 'Riders today', 'Walkers and riders today', 'Length', 'Climbs', 'Falls', 'Steepest stretch'],
          stats: [...(d.insight?.run(r) ?? []), ['Length', metres(r.length)], [r.drop >= 0 ? 'Falls' : 'Climbs', metres(Math.abs(r.drop))], ['Steepest stretch', percent(r.maxGrade)], ['Upkeep while open', `${money(perDay + (r.rule === 'path' && snowy ? rolled : 0))} a day`]],
          issues: r.closed ? ['Shut by you: nobody is sent along it and it is not tended. Anyone on it walks on to its end. Open it again below.'] : [],
          // (a view at its end is a good thing to know, not something to see to: it is told under About)
          notes: d.insight?.runNotes?.(r) ?? [],
          facts: [...r.notes.filter((t) => !/touches nothing/.test(t)).map((t) => `${t}.`), ...info],
          controls: [
            r.track
              ? { id: 'runRule', label: 'Open', kind: 'choice', value: r.closed ? 'shut' : r.rule === 'path' ? 'path' : 'auto', options: [{ value: 'auto', label: 'By rule', title: `Tracks are set when ${TRACK_SNOW} cm of snow lie along it; a footpath when it is clear` }, { value: 'path', label: 'Footpath', title: 'A footpath whatever lies on it: rolled for walkers in snow, and no tracks are set' }, { value: 'shut', label: 'Shut', title: 'Nobody is sent along it' }] }
              : { id: 'runRule', label: 'Open', kind: 'choice', value: r.closed ? 'shut' : r.rule === 'path' ? 'path' : 'auto', options: [{ value: 'auto', label: 'By rule', title: 'Open when it is clear of snow' }, { value: 'path', label: 'Open', title: 'In snow too: a track is rolled, at a cost by the day' }, { value: 'shut', label: 'Shut', title: 'Nobody is sent along it' }] },
            { id: 'summerUse', label: r.track ? 'In summer' : 'For', kind: 'choice', value: use, options: [{ value: 'walk', label: 'Walkers' }, { value: 'bike', label: 'Bikes' }, { value: 'both', label: 'Both' }] },
          ],
          actions: [...(bikes ? ([{ id: 'staged', label: `Shape it for bikes · ${money(resort.bikeFitCost(r))}`, primary: true }, { id: 'unstage', label: 'Not now' }] as CardAction[]) : []), { id: 'demolish', label: 'Remove trail', danger: true }],
        };
      }
      if (r) {
        const own = resort.linksOf(r, r.id);
        // two runs that finish together are said once, not as each ending on the other and crossing on the way
        const meets = own.filter((l) => l.kind === 'end' && resort.linksOf(l.run, l.run.id).some((b) => b.kind === 'end' && b.run.id === r.id)).map((l) => l.run);
        const info = [...meets.map((m) => `Comes in together with ${m.name} at the bottom`), ...linkLines(own.filter((l) => !meets.includes(l.run)))];
        // and the runs that leave it or feed into it
        for (const o of resort.runs) {
          if (o.id === r.id || meets.includes(o)) continue;
          for (const l of resort.linksOf(o, o.id)) {
            if (l.run.id !== r.id || l.kind === 'cross') continue;
            const t = l.kind === 'start' ? `${o.name} branches off it` : `${o.name} runs into it`;
            if (!info.includes(t)) info.push(t);
          }
        }
        const snow = r.surface >= 0.85 ? 'freshly groomed' : r.surface >= 0.6 ? 'good' : r.surface >= 0.35 ? 'chopped up' : 'moguls';
        {
          const level = boardFlat(r);
          if (level >= 40) info.push(`${metres(level)} of it are too level for a snowboard to glide over: people on boards push along there with one foot out, and take another way where there is one.`);
        }
        if (!r.groom) info.push('Left ungroomed: it costs nothing, strong skiers like the bumps and the powder after a snowfall, beginners suffer.');
        else if (r.groomAt < 1) info.push(`Groomed by need: the snowcats come only once the surface has worn under ${Math.round(r.groomAt * 100)}%, or when fresh snow lies on it. Now ${Math.round(r.surface * 100)}%.`);
        // (what there is to say about something being bought just now: shown by its button, not folded away)
        const live: string[] = [];
        const issues: string[] = [];
        const held = d.insight?.runHeld?.(r) ?? '';
        if (held) issues.push(held);
        else if (r.closed) issues.push('Shut by you: nobody is sent down it, it is not groomed and the patrol does not watch it. Anyone left above it with no other way still comes down. Open it again below.');
        const shut = resort.avalanches.closureOn(r);
        if (shut) issues.push(shut.buried ? `Buried by an avalanche from ${shut.path?.name ?? 'above'}: shut where it lies until the snowcats have cleared it, ${until(shut.until)}.` : `Roped off under ${shut.path?.name ?? 'the slope above'}: the avalanche danger there is too high. It opens when the slope has settled, or once a blasting team has shot it.`);
        else {
          const over = overResort().filter((q) => q.runs.some((x) => x.run === r));
          if (over.length) info.push(`Under ${over.length === 1 ? `the avalanche path ${over[0].name}` : `${over.length} avalanche paths (${list(over.slice(0, 3).map((q) => q.name))})`}: when the danger there is high the run is roped off, and a slide buries it. The avalanche map (5) shows where.`);
        }
        // the snow as it lies now: at the top of the run, where it is thinnest, and the mean along it
        const cm = (v: number): string => (v >= 1 ? `${Math.round(v)} cm` : 'bare');
        const wholeGun = r.gunFrom <= 1 && r.gunTo >= r.length - 1;
        const thinGunned = resort.gunned(r, Math.round(r.snowAt / RUN_STEP));
        const thinAt = r.snowAt < 40 ? 'at the top' : r.snowAt > r.length - 40 ? 'at the bottom' : `${metres(r.snowAt)} from the top`;
        // where the snow is too thin to ski, as it lies now, and what that has done to the run
        const sn = snowNow(r);
        const gunFix = !r.cannons ? ' Snow cannons there would keep it white.' : !wholeGun ? ' Its cannons do not reach that part: lengthen them with the two sliders below, and only the metres added are paid for.' : '';
        if (r.use === 'ski' && !r.closed && r.rule !== 'ski') {
          if (r.shutLength >= r.length * 0.85)
            issues.push(`Roped off from top to bottom: there is too little snow on ${sn.where || 'part of it'}, and no other run or lift joins it past that${sn.share > 0.05 ? `, so the ${Math.round(sn.share * 100)}% of it that has the snow cannot be reached` : ''}.${gunFix} Set to Open, people ski what has the snow and walk the bare part with their skis.`);
          else if (r.shutLength > 0) issues.push(`Skied in part: ${ropedWord(r)} is roped off, for too little snow on ${sn.where || 'it'}.${gunFix} Set to Open, people walk the bare part with their skis.`);
          else if (goneSince(r) > 0) issues.push(`The snow has gone from ${sn.where} since this morning: ${Math.round(sn.share * 100)}% of the run has enough left. It is closed at the next full hour while the lifts run; whoever is above it still comes down.${gunFix}`);
        }
        // thin cover is seen on the piste and felt by the people on it: say what it does and where it ends
        const skied = r.use === 'ski';
        const thinNote =
          skied && r.shutLength <= 0 && r.snow < SNOW_GOOD - 2 && goneSince(r) <= 0
            ? [
                `Thin cover: ${Math.round(r.snow)} cm where it is thinnest, ${thinAt}${r.snow < SNOW_MIN ? ', and the ground shows through' : ''}. Under ${SNOW_GOOD} cm skiers like a run less, the more so the thinner it gets; ${
                  r.rule === 'ski' ? `you keep it open, so nothing is roped off: under ${SNOW_MIN} cm they fall more, and where it is bare they carry their skis.` : `a stretch with under ${SNOW_MIN} cm in the morning is roped off for the day.`
                }${!r.cannons ? ' Snow cannons would hold it.' : !thinGunned ? ' That place lies outside the stretch the cannons cover: lengthen it to hold that too.' : ''}`,
              ]
            : [];
        // what it is today, and who said so: the snow on it, or the owner
        const share = (v: number) => `${Math.round(v * 100)}%`;
        const pathWord = r.summerUse === 'walk' ? 'A footpath' : r.summerUse === 'bike' ? 'A bike trail' : r.summerUse === 'both' ? 'A path for walkers and bikes' : 'Rested';
        const todayWord = r.closed
          ? 'Shut by you'
          : r.use === 'ski'
            ? r.rule === 'ski'
              ? `A ski run, kept open by you${r.walked > 0 ? ` · ${metres(r.walked)} of it bare and walked` : ''}`
              : r.shutLength >= r.length * 0.85
                ? `Roped off · too little snow on ${sn.where || 'part of it'}`
                : r.shutLength > 0
                  ? `Skied in part · ${metres(r.length - r.shutLength)} of ${metres(r.length)} · ${ropedWord(r)} roped off`
                  : `A ski run · ${sn.share >= 0.999 ? 'all of it has the snow' : `${share(sn.share)} of it has the snow now, too little on ${sn.where}`}${r.walked > 0 ? ` · ${metres(r.walked)} walked` : ''}`
            : r.use === 'path'
              ? `${pathWord}${r.rule === 'path' ? (r.white >= PATH_CLEAR ? ', kept open by you · a track rolled in the snow' : ', by your word') : ' · the snow has gone'}`
              : r.summerUse === 'rest' && r.white < PATH_CLEAR
                ? 'Rested: cows graze it'
                : `Neither · ${share(sn.share)} of it has the snow to ski${r.rule === 'auto' && sn.share >= 0.5 ? ': it opens when all of it has' : ''}, white on ${share(r.white)}`;
        info.push(
          r.rule === 'ski'
            ? `A ski run whatever lies on it: nothing is roped off for lack of snow. Thin snow is skied, with more falls and less liking; where the ground is bare people take their skis off and walk, which costs them time and a little of their mood.`
            : r.rule === 'path'
              ? `A path whatever lies on it: nobody skis it. While snow lies on it a track is rolled for walkers each morning, for about ${money(r.length * WINTER_PATH_PER_M)} a day.`
              : `By rule: it opens as a ski run on the morning all of it, from edge to edge, has ${SNOW_MIN} cm or more, so nobody skis on grass. A stretch that loses its snow later is roped off, and shuts the run below it; it stays a ski run until less than ${share(SKI_UNTIL)} of it has the snow. When the snow has gone from most of it, it is a path. In between it is neither. Snow that falls during the day opens it the same day. To open it sooner, cover the bare part with cannons or set it to Open: then what is bare is walked.`,
        );
        const snowRows: [string, string][] = [
          ['Snow at the top', cm(r.snowTop)],
          ['Snow at its thinnest', `${cm(r.snow)} · ${thinAt}${r.shutLength <= 0 && r.thin > 0.3 ? ' · thin' : ''}`],
          ['Snow on average', cm(r.snowMean)],
          ...(r.made >= 1 ? ([['Machine snow', `${Math.round(r.made)} cm ${wholeGun ? 'along the whole run' : `between ${metres(r.gunFrom)} and ${metres(r.gunTo)} from the top`}`]] as [string, string][]) : []),
          ...(r.kept >= 1 ? ([['Snow from the depot', `${Math.round(r.kept)} cm ${r.keptFrom < 1 && r.keptTo > r.length - 1 ? 'along the whole run' : `between ${metres(r.keptFrom)} and ${metres(r.keptTo)} from the top`}`]] as [string, string][]) : []),
        ];
        if (gunPlan && gunPlan.id !== r.id) gunPlan = null;
        const st = stretchOf(r);
        const whole = (a: number, b: number) => a < 1 && b > r.length - 1;
        const where = (a: number, b: number) => (whole(a, b) ? 'the whole run' : `${metres(b - a)} of it, from ${a < 1 ? 'the top' : `${metres(a)} from the top`} to ${b > r.length - 1 ? 'the bottom' : `${metres(b)} from the top`}`);
        const cannonCost = resort.cannonCost(r, st.to - st.from);
        if (r.cannons) info.push(`Snow cannons on ${where(r.gunFrom, r.gunTo)}: they make up to ${CANNON_TARGET} cm of hard-wearing snow on nights colder than −2°, at about € ${Math.round((resort.gunArea(r) / 10_000) * SNOW_COST).toLocaleString('en')} a centimetre.${r.making ? ' They are running now.' : r.snowOn && r.made >= CANNON_TARGET - 0.5 ? ' The run has all the snow they make; they start again when some of it has gone.' : ''}`);
        if (r.lights) info.push(r.lightsOn ? `Floodlit: open again from a quarter to six until nine if a lift leads to it, for about € ${Math.round((r.length * LIGHT_POWER_PER_M * 3.25) / 10) * 10} of power an evening. Evening skiers buy the evening ticket (Money, Tickets); the snowcats start late.` : 'Floodlights fitted but switched off: the run stays dark in the evening.');
        const moving = r.cannons && (Math.abs(st.from - r.gunFrom) > 1 || Math.abs(st.to - r.gunTo) > 1);
        if (r.rule !== 'path' && r.length >= 200 && (!r.cannons || moving)) (moving || staged?.what === 'cannons' ? live : info).push(`Snowmaking would cover ${where(st.from, st.to)}: the pale blue stretch. The two sliders set where it starts and ends, in metres down the run; the lowest part goes bare first.`);
        // cannons can go in a stretch at a time: what stands is not paid for again
        if (r.rule !== 'path' && r.length >= 200 && r.cannons && !moving && !whole(r.gunFrom, r.gunTo)) info.push('To take the cannons further up or down, move the two sliders: only the metres added are paid for.');
        if (moving) {
          const mv = moveCost(r);
          live.push(mv.removed < 1 ? `That is ${metres(mv.added)} more than stands now: only those are paid for, at the same price a metre.` : mv.added < 1 ? `That is ${metres(mv.removed)} fewer than stand now: they are sold on.` : `${metres(mv.added)} new, paid for; ${metres(mv.removed)} taken out and sold on. The cannons that stay cost nothing.`);
        }
        const move = moving ? moveCost(r) : null;
        const top = Math.round(r.length / 20) * 20;
        if (staged && (staged.what === 'addon' || staged.what === 'extra' || staged.what === 'service' || staged.id !== r.id)) staged = null;
        const guns = staged?.what === 'cannons' ? staged : null;
        const lamps = staged?.what === 'lights' ? staged : null;
        const lightCost = resort.lightCost(r);
        const buy: CardAction[] = [];
        if (guns) buy.push(guns.on ? { id: 'staged', label: `Fit snow cannons · ${money(cannonCost)}`, primary: true } : { id: 'staged', label: `Remove the cannons · ${money(resort.cannonCost(r, r.gunTo - r.gunFrom) * SALVAGE)} back`, primary: true });
        if (lamps) buy.push(lamps.on ? { id: 'staged', label: `Put up floodlights · ${money(lightCost)}`, primary: true } : { id: 'staged', label: `Take the floodlights down · ${money(lightCost * SALVAGE)} back`, primary: true });
        const bikes = staged?.what === 'bikes' ? staged : null;
        if (bikes) buy.push({ id: 'staged', label: `Shape it for bikes · ${money(resort.bikeFitCost(r))}`, primary: true });
        const laying = staged?.what === 'feature' ? staged : null;
        const has = r.feature ? RUN_FEATURES[r.feature] : null;
        if (laying) {
          const f = laying.feature ? RUN_FEATURES[laying.feature] : null;
          buy.push(f ? { id: 'staged', label: `Lay out the ${f.name.toLowerCase()} · ${money(f.cost - (has ? has.cost * SALVAGE : 0))}`, primary: true } : { id: 'staged', label: `Clear the ${has?.name.toLowerCase() ?? 'run'} · ${money((has?.cost ?? 0) * SALVAGE)} back`, primary: true });
          if (f) live.push(`${f.name}. ${f.blurb} Keeping it costs ${money(f.perDay)} a winter day.`);
        } else if (has) info.push(`${has.name}: ${has.short}. Keeping it costs ${money(has.perDay)} a winter day.`);
        if (staged) buy.push({ id: 'unstage', label: 'Not now' });
        // what it is in summer, where that is not simply a meadow people walk down
        if (r.summerUse === 'bike' || r.summerUse === 'both') info.push(`As a path it is a bike trail${r.summerUse === 'both' ? ', and a footpath beside the bikes\u2019 line' : ': walkers keep off it'}. Riders bring their bikes up on a chairlift or gondola and pay the bike pass, twice a walker\u2019s ticket. Keeping it in shape costs ${money(r.length * BIKE_UPKEEP_PER_M)} a day while it is one.`);
        else if (r.summerUse === 'rest') info.push('Rested when the snow has gone: the farmer\u2019s cows graze it, nobody is sent down it, and it costs nothing to keep.');
        // a run that tilts across can have a bench cut for it afterwards
        const est = r.tiltLength >= 24 && !staged && !move ? resort.benchEstimate(r) : null;
        const cutIn = est && est.length >= 24 && est.cost > 0 ? est : null;
        if (cutIn) info.push(`${metres(cutIn.length)} of it tilts sideways. Cutting it in moves ${cubic(cutIn.volume)} of earth: the uphill side is cut, the other filled, and the piste lies level across. That usually makes it easier.`);
        return {
          title: r.name,
          badge: r.cls,
          strip: r.steep,
          state: { tint: STATE_HEX[runState(r, resort, held ? 'race' : '').key], text: todayWord },
          main: 'runRule',
          keys: ['Skiing it now', 'Walking it now', 'Riding it now', 'On it now', 'Descents today', 'Walkers today', 'Riders today', 'Walkers and riders today', 'Snow at its thinnest', 'Surface', 'Length', 'Steepest pitch', 'View along it'],
          stats: [
            ...(d.insight?.run(r) ?? []),
            // as a path there is no snow to speak of
            ...(skied ? ([...snowRows, ...(r.powder >= 2 ? [['Fresh on top', `${Math.round(r.powder)} cm`]] : []), ['Surface', `${snow} · ${Math.round(r.surface * 100)}%`]] as [string, string][]) : []),
            ...runStats(r),
            ['Width', metres(r.width)],
            ['Ground', r.bench ? 'Cut in where it tilts' : r.smooth ? 'Smoothed' : 'As it lies'],
            ...(has ? ([['Laid out on it', has.name]] as [string, string][]) : []),
          ],
          issues,
          notes: [...thinNote, ...r.notes, ...(d.insight?.runNotes?.(r) ?? [])],
          info: live,
          facts: info,
          controls: [
            ...(held ? [] : [{ id: 'runRule', label: 'Open as', kind: 'choice', value: r.closed ? 'shut' : r.rule, options: [{ value: 'auto', label: 'By rule', title: `The snow decides: a ski run when all of it has ${resort.rules.openAt} cm, a path when it has gone` }, { value: 'ski', label: 'Open', title: 'A ski run whatever lies on it; a bare part is walked' }, { value: 'path', label: 'Path', title: 'Nobody skis it; under snow a track is rolled' }, { value: 'shut', label: 'Shut', title: 'Nobody is sent down it' }] } as CardControl]),
            { id: 'summerUse', label: 'As a path', group: 'Operate', kind: 'choice', value: bikes ? bikes.use : r.summerUse, options: [{ value: 'walk', label: 'Footpath' }, { value: 'bike', label: 'Bikes' }, { value: 'both', label: 'Both' }, { value: 'rest', label: 'Rested' }] },
            // what is laid out on it: only what this run can take is offered
            {
              id: 'feature',
              label: 'On the run',
              group: 'Fit it out',
              kind: 'choice',
              value: laying ? (laying.feature ?? 'none') : (r.feature ?? 'none'),
              options: [{ value: 'none', label: 'Nothing' }, ...RUN_FEATURE_ORDER.filter((f) => f === r.feature || !resort.featureIssue(r, f)).map((f) => ({ value: f, label: f === r.feature ? RUN_FEATURES[f].name : `${RUN_FEATURES[f].name} · ${money(RUN_FEATURES[f].cost)}` }))],
            },
            { id: 'groom', label: 'Grooming', group: 'Operate', kind: 'choice', value: !r.groom ? 'off' : r.groomAt >= 1 ? 'on' : String(Math.round(r.groomAt * 100)), options: [{ value: 'on', label: 'Every night' }, { value: '80', label: 'Under 80%' }, { value: '70', label: 'Under 70%' }, { value: 'off', label: 'Leave it' }] },
            {
              id: 'cannons',
              label: 'Snowmaking',
              group: 'Fit it out',
              kind: 'choice',
              value: guns ? (guns.on ? 'on' : 'none') : !r.cannons ? 'none' : r.snowOn ? 'on' : 'off',
              options: r.cannons
                ? [{ value: 'on', label: 'Running' }, { value: 'off', label: 'Paused' }, { value: 'none', label: 'Remove' }]
                : [{ value: 'none', label: 'None' }, { value: 'on', label: `Cannons · ${money(cannonCost)}` }],
            },
            // which part of the run the cannons cover: the pale blue stretch on the mountain
            ...(r.rule === 'path' || r.length < 200
              ? []
              : ([
                  { id: 'gunFrom', label: 'Snow from', group: 'Fit it out', kind: 'range', min: 0, max: top, step: 20, value: Math.round(st.from / 20) * 20, unit: ' m' },
                  { id: 'gunTo', label: 'down to', group: 'Fit it out', kind: 'range', min: 0, max: top, step: 20, value: Math.round(st.to / 20) * 20, unit: ' m' },
                ] as CardControl[])),
            ...(r.rule === 'path'
              ? []
              : ([
                  {
                    id: 'lights',
                    label: 'Night skiing',
                    group: 'Fit it out',
                    kind: 'choice',
                    value: lamps ? (lamps.on ? 'on' : 'none') : !r.lights ? 'none' : r.lightsOn ? 'on' : 'off',
                    options: r.lights
                      ? [{ value: 'on', label: 'Floodlit' }, { value: 'off', label: 'Dark' }, { value: 'none', label: 'Remove' }]
                      : [{ value: 'none', label: 'None' }, { value: 'on', label: `Floodlights · ${money(lightCost)}` }],
                  },
                ] as CardControl[])),
          ],
          actions: [
            ...buy,
            ...(move ? [{ id: 'moveGuns', label: move.removed < 1 ? `Add ${metres(move.added)} of cannons · ${money(move.cost)}` : move.added < 1 ? `Take out ${metres(move.removed)} of cannons · ${money(-move.cost)} back` : move.cost > 0 ? `Move the cannons · ${money(move.cost)}` : move.cost < 0 ? `Move the cannons · ${money(-move.cost)} back` : 'Move the cannons', primary: true } as CardAction] : []),
            ...(cutIn ? [{ id: 'bench', label: `Cut it in · ${money(cutIn.cost)}` } as CardAction] : []),
            { id: 'demolish', label: 'Remove run', danger: true },
          ],
        };
      }
    }
    if (selected?.kind === 'lift') {
      const l = resort.lifts.find((x) => x.id === selected!.id);
      if (l) {
        const t = LIFT_TYPES[l.type];
        const limit = resort.windLimit(l);
        const controls: CardControl[] = [{ id: 'mode', label: 'Running', kind: 'choice', value: l.mode, options: [{ value: 'auto', label: 'By rule', title: 'Stops for wind over its limit; stands by when nothing open leads to it or from it' }, { value: 'open', label: 'Open', title: 'Runs whatever the wind and whoever comes' }, { value: 'closed', label: 'Shut', title: 'Switched off' }] }];
        if (staged && (staged.what !== 'addon' || staged.id !== l.id || !t.addons.includes(staged.addon))) staged = null;
        const extra = staged?.what === 'addon' ? staged : null;
        for (const a of t.addons) {
          const has = l.addons.includes(a);
          const want = extra && extra.addon === a ? extra.on : has;
          controls.push({ id: `addon:${a}`, label: ADDONS[a].name, group: 'Fit it out', kind: 'choice', value: want ? 'on' : 'off', options: [{ value: 'off', label: 'None' }, { value: 'on', label: has ? 'Fitted' : `Fit · ${money(resort.addonCost(l, a))}` }] });
        }
        const parts = runsInParts(l);
        // a gondola with a mid-station: each stretch has its own switch
        if (parts) l.sections.forEach((sec, k) => controls.push({ id: `section:${k}`, label: cap(sectionName(k, l.sections.length)), group: 'Operate', kind: 'choice', value: sec.shut ? 'shut' : 'open', options: [{ value: 'open', label: 'Open' }, { value: 'shut', label: 'Shut' }] }));
        if (!onSnow(l.type)) controls.push({ id: 'pace', label: l.pace !== 'auto' && resort.byQueue(l) ? 'Pace on ski days' : 'Pace', group: 'Operate', kind: 'choice', value: l.pace, options: [...PACE_ORDER.map((p) => ({ value: p as string, label: PACES[p].name })), { value: 'auto', label: 'By the queue' }] });
        const mids = l.stations.length - 2;
        if (dropStation && (dropStation.id !== l.id || dropStation.k > mids)) dropStation = null;
        if (mids > 0) controls.push({ id: 'dropStation', label: mids === 1 ? 'Mid-station' : 'Mid-stations', group: 'Fit it out', kind: 'choice', value: String(dropStation?.k ?? 0), options: [{ value: '0', label: 'Keep' }, ...Array.from({ length: mids }, (_, i) => ({ value: String(i + 1), label: mids === 1 ? 'Take out' : `Take out no. ${i + 1}` }))] });
        if (!onSnow(l.type)) controls.push({ id: 'summer', label: 'People on foot', group: 'Operate', kind: 'choice', value: l.summer ? 'on' : 'off', options: [{ value: 'on', label: 'Carried' }, { value: 'off', label: 'Skiers only' }] });
        const notes = [...l.notes.filter((n) => !n.startsWith('An exposed line'))];
        // on Automatic a lift stands by on a day when nobody could use it: nothing open leads to it or away from it
        const resting = l.idle && l.mode === 'auto';
        const aboard = d.insight?.aboard?.(l) ?? 0;
        if (resting)
          notes.push(
            onSnow(l.type)
              ? `Standing by: a ${l.type === 'carpet' ? 'conveyor' : 'drag lift'} needs snow under it and a ski run to serve, and none it leads to is skied today. It starts by itself on the morning one is, and costs nothing meanwhile.`
              : !l.summer && !resort.skiing
                ? 'Standing by: nothing is skied today and it is set to carry skiers only. Set it to carry people on foot and it runs for the walkers.'
                : 'Standing by: nobody could use it today, because nothing that is open leads to it or away from it. It starts by itself when that changes, and costs nothing meanwhile. Set it to Open to run it all the same.',
          );
        if (l.mode === 'open' && l.windNow >= limit) notes.push(`Running in ${Math.round(l.windNow)} km/h, over its ${limit} km/h limit: you switched the wind rule off`);
        if (l.mode === 'open' && l.idle) notes.push('Running by your word, though nobody could use it today: nothing that is open leads to it or away from it.');
        if (l.mode === 'closed') notes.push('Switched off by you. Set it to By rule to let the wind and the day\u2019s need run it.');
        const info = l.addons.map((a) => ADDONS[a].blurb);
        // (what there is to say about something being bought just now: shown by its button, not folded away)
        const live: string[] = [];
        // another kind of lift on the same line
        if (rebuildAs && (rebuildAs.id !== l.id || rebuildAs.type === l.type)) rebuildAs = null;
        controls.push({ id: 'rebuild', label: 'Rebuild as', group: 'Fit it out', kind: 'choice', value: rebuildAs?.type ?? l.type, options: LIFT_ORDER.map((id) => ({ value: id, label: LIFT_TYPES[id].short })) });
        const issues: string[] = [];
        const mending = resort.avalanches.repairs.find((x) => x.lift === l.id);
        if (mending) issues.push(`A tower was broken by an avalanche: shut for repair, running again ${until(mending.until)}.`);
        const stats: [string, string][] = [];
        const actions: CardAction[] = [];
        if (extra) {
          const ad = ADDONS[extra.addon];
          const cost = resort.addonCost(l, extra.addon);
          if (extra.on) live.push(`${ad.name}: ${ad.blurb} They cost € ${ad.runningPerHour} more an hour to run${ad.wind ? `, and the lift stops ${Math.abs(ad.wind)} km/h ${ad.wind < 0 ? 'sooner' : 'later'} in wind` : ''}.`);
          actions.push({ id: 'staged', label: extra.on ? `Fit ${ad.name.toLowerCase()} · ${money(cost)}` : `Take off the ${ad.name.toLowerCase()} · ${money(cost * SALVAGE)} back`, primary: true }, { id: 'unstage', label: 'Not now' });
        }
        if (dropStation) {
          const np = resort.planNoStation(l, dropStation.k);
          issues.push(...np.plan.issues);
          live.push(`Without ${mids === 1 ? 'the mid-station' : `mid-station no. ${dropStation.k}, counted from the bottom,`} the line runs straight between its neighbours. Runs that end or start there lose their lift.`);
          actions.push({ id: 'dropStation', label: `Take the mid-station out · ${money(np.cost)}`, primary: true, disabled: np.plan.issues.length > 0 }, { id: 'unstage', label: 'Not now' });
        }
        if (!onSnow(l.type)) {
          const unit = t.family === 'cabin' ? 'cabin' : 'chair';
          const rate = (p: LiftPace) => `€ ${Math.round(runningRate(t, l.addons, p))}`;
          const carries = (p: LiftPace) => liftCapacity(t, p).toLocaleString('en');
          if (l.pace !== 'auto' && resort.byQueue(l)) info.push(`Nothing is skied today, so its queue sets its pace (a rule in Open and shut): a third of its ${unit}s while it is quiet, a step more when people wait over about two and a half minutes. Now at ${PACES[l.paceNow].name.toLowerCase()}: ${carries(l.paceNow)} people an hour for about ${rate(l.paceNow)} an hour of turning. On a day with skiing it runs at ${PACES[l.pace].name.toLowerCase()}, as set here.`);
          else if (l.pace === 'auto') info.push(`Pace by the queue: it goes up a step when people wait more than about two and a half minutes, down again when the ${unit}s go up half empty. Now at ${PACES[l.paceNow].name.toLowerCase()}: ${carries(l.paceNow)} people an hour for about ${rate(l.paceNow)} an hour of turning.`);
          else if (l.paceNow !== 'full') info.push(`At ${PACES[l.paceNow].name.toLowerCase()} pace the rope runs at ${ropeSpeed(t, l.paceNow).toFixed(1)} m/s with ${l.paceNow === 'half' ? 'a little over half' : 'four in ten'} of the ${unit}s on it: ${carries(l.paceNow)} people an hour instead of ${carries('full')}, for about ${rate(l.paceNow)} an hour of turning instead of ${rate('full')}. The ride takes ${clock(l.rideTime)}.`);
          else info.push(`On quiet days it can be run at half or a third: fewer ${unit}s on a rope eased a little, so the ride takes hardly longer. Half carries ${carries('half')} an hour for about ${rate('half')} an hour of turning instead of ${rate('full')}; a third carries ${carries('third')} for ${rate('third')}. “By the queue” sets the pace by how many are waiting.`);
          if (parts) info.push(`Each ${l.sections.length === 2 ? 'of its two sections' : 'section'} is a loop of its own: one can be shut, or stand still for wind, while the ${l.sections.length === 2 ? 'other runs' : 'others run'}. People then ride only between stations joined by running sections.`);
        }
        if (rebuildAs) {
          const nt = LIFT_TYPES[rebuildAs.type];
          const up = resort.planUpgrade(l, rebuildAs.type);
          stats.push([`As ${nt.short}`, `${up.plan.capacity.toLocaleString('en')} / h · ${clock(up.plan.rideTime)}`], ['Rebuilding costs', money(up.cost)]);
          issues.push(...up.plan.issues);
          const lost = l.addons.filter((a) => !up.addons.includes(a));
          live.push(`${nt.name}: ${nt.about}`);
          live.push(`The line stays where it is. A new ${liftNoun(nt)} here costs ${money(up.plan.cost)}; ${money(up.credit)} comes off for the old lift.${lost.length ? ` It cannot carry ${lost.map((a) => ADDONS[a].name.toLowerCase()).join(' or ')}.` : ''} People on the lift are set down first.`);
          actions.push({ id: 'rebuild', label: `Rebuild as ${nt.short} · ${money(up.cost)}`, primary: true, disabled: up.plan.issues.length > 0 });
        }
        if (!onSnow(l.type) && l.summer) info.push(`It carries people on foot and with bikes, up and down. ${resort.rules.quiet === 'queue' ? `On a day when nothing is skied its queue sets its pace: a third of its ${t.family === 'cabin' ? 'cabins' : 'chairs'} while it is quiet, at about four tenths of the cost of turning, and more of them as people wait.` : 'On a day when nothing is skied it runs at the pace set here.'}`);
        if (l.mode === 'auto') info.push(`By rule: stops at ${limit} km/h and starts again once the wind has dropped below ${limit - 8}; and it stands by, at no cost, on a day when nothing that is open leads to it or away from it.`);
        return {
          title: l.name,
          hint: `${t.name}${l.stations.length > 2 ? ` with ${l.stations.length - 2 === 1 ? 'a mid-station' : `${l.stations.length - 2} mid-stations`}` : ''}`,
          about: t.about,
          state: { tint: STATE_HEX[liftState(l).key], text: `${cap(liftState(l).text)}${l.status !== 'running' && aboard > 0 ? ` · turning until the ${aboard} on it are off` : ''}` },
          main: 'mode',
          keys: ['Waiting now', 'Riding now', 'Rides today', 'Mean wait today', 'Capacity', 'Ride', 'Length', 'Climb'],
          stats: [...(d.insight?.lift(l) ?? []), ...liftStats(l), ...(onSnow(l.type) ? [] : ([['Pace now', `${PACES[l.paceNow].name}${resort.byQueue(l) ? ' · by the queue' : ''}`]] as [string, string][])), ...(parts ? l.sections.map((s, k): [string, string] => [cap(sectionName(k, l.sections.length)), `${resting ? 'Standing by' : s.status === 'closed' && s.shut && l.mode !== 'closed' ? 'Shut' : STATUS[s.status]} · wind ${Math.round(s.windNow)} of ${limit} km/h`]) : ([['Wind on the line', `${Math.round(l.windNow)} of ${limit} km/h`]] as [string, string][])), ['Wind stops it', days(resort.windShutOf(l))], ...stats],
          issues,
          notes: [...notes, ...(d.insight?.liftNotes?.(l) ?? [])],
          info: live,
          facts: info,
          going: d.insight?.liftGoing?.(l),
          controls,
          actions: [...actions, ...(mids < t.maxBends && !extra && !rebuildAs && !dropStation ? [{ id: 'station', label: 'Add a mid-station' } as CardAction, { id: 'leg', label: 'Add a leg' } as CardAction] : []), { id: 'demolish', label: 'Remove lift', danger: true }],
        };
      }
    }
    if (selected?.kind === 'building') {
      const b = resort.buildings.find((x) => x.id === selected!.id);
      if (b && b.owner) {
        // a villager's own business: to look at, and to buy if the owner wants it
        const t = BUILDING_TYPES[b.kind];
        const site = (b.site ?? 0) > 0;
        const offer = buyPrice(b);
        const mending = resort.avalanches.repairs.find((x) => x.building === b.id);
        const does =
          t.role === 'beds'
            ? 'Its guests sleep in the village, need nowhere to park, and ski here every day of their stay with your pass. The price of the room is the family\u2019s.'
            : b.kind === 'shop'
              ? 'It hires out skis. While you have no rental it takes the whole trade; beside a rental of yours it takes four hires in ten.'
              : 'Your visitors eat and drink here like anywhere else, and go home happier for it. What they pay is the family\u2019s.';
        return {
          title: b.name,
          hint: `${t.name}, the ${b.family ?? 'village'} family\u2019s own`,
          about: 'They built it and they run it: it costs you nothing and earns you nothing directly.',
          stats: site
            ? [['Being built', `opens in ${b.site} day${b.site === 1 ? '' : 's'}`]]
            : [...(d.insight?.building?.(b) ?? []), ...(t.role === 'beds' ? ([['Beds', String(t.places)]] as [string, string][]) : servesGuests(t) ? ([['Seats', String(t.places)]] as [string, string][]) : [])],
          notes: mending ? [`Hit by an avalanche: shut for repair, open again ${until(mending.until)}.`] : !site && !b.open ? ['Shuttered: too few visitors came. It opens again when trade is back.'] : [],
          facts: [does],
          info: offer > 0 ? [`The family would sell for ${money(offer)}. Then it is yours to staff, to price and to keep up.`] : [],
          controls: [],
          actions: offer > 0 ? [{ id: 'buyout', label: `Buy it · ${money(offer)}` }] : [],
        };
      }
      if (b) {
        const t = BUILDING_TYPES[b.kind];
        const food = servesGuests(t);
        const beds = t.role === 'beds';
        const price = t.spend * PRICE_LEVEL[b.price] * (beds && b.skiIn ? 1.15 : 1) * (food ? spendFactor(b) : 1) * (beds && hasExtra(b, 'spa') ? 1.12 : 1);
        // (what the place gives, settled when it was built, is told under About; what the day brings stands at the top)
        const place = t.role === 'service' ? [] : b.notes;
        const notes: string[] = [];
        if (b.kind === 'igloo') notes.push(b.melted ? `Melted. It is built again when ${IGLOO_BUILDS} cm of snow lie here and it freezes.` : `It stands while more than ${IGLOO_MELTS} cm of snow lie here.`);
        // what can be added to it, and what is being added
        if (staged && ((staged.what !== 'extra' && staged.what !== 'service') || staged.id !== b.id)) staged = null;
        const adding = staged?.what === 'extra' ? staged : null;
        const serving = staged?.what === 'service' ? staged : null;
        const wage = wagesOf(b) * resort.wageFactor;
        const fitted = (b.extras ?? []).map((x) => EXTRAS[x].name.toLowerCase());
        notes.push(...(d.insight?.buildingNotes?.(b) ?? []));
        const mending = resort.avalanches.repairs.find((x) => x.building === b.id);
        if (mending) notes.push(`Hit by an avalanche: shut for repair, open again ${until(mending.until)}.`);
        else if (!b.open) notes.push(t.role === 'service' ? 'Closed: no wages, and it does nothing. Upkeep still has to be paid.' : 'Closed: no wages, no income. Upkeep still has to be paid.');
        else if (eco && !eco.inSeason(b) && b.kind !== 'igloo') notes.push(b.kind === 'rink' ? 'A meadow for now: it is ice again when the winter comes or snow lies here. No wages are paid meanwhile.' : t.season === 'winter' ? 'Out of season: it opens by itself when snow lies here. No wages are paid meanwhile.' : 'Out of season: it opens by itself when the snow has gone from here and the winter is over. No wages are paid meanwhile.');
        const seen = d.insight?.building?.(b) ?? [];
        const stats: [string, string][] = food
          ? [...seen, ['Seats', String(seatsOf(b))], ['A guest spends', `€ ${price.toFixed(1)}`], ['Wages a day', money(wage)], ['Supplied by', b.supplier], ...(dormBedsOf(b) && b.supply !== 'road' ? ([['Beds under the roof', String(dormBedsOf(b))]] as [string, string][]) : [])]
          : beds
            ? [...seen, ['Beds', String(t.places)], ['A night', `€ ${price.toFixed(0)}`], ['Wages a day', money(wage)], ['Supplied by', b.supplier], ...(hasExtra(b, 'carpark') ? ([['Garage', `${GARAGE_PLACES[b.kind] ?? 0} day visitors' cars`]] as [string, string][]) : [])]
            : t.role === 'fun'
              ? [...seen, ['Room for', `${t.places} a day`], [b.kind === 'view' ? 'Ride and entry' : 'Entry', t.spend > 0 ? `€ ${price.toFixed(0)}` : 'free'], ['Wages a day', money(wage)], ['Fills your beds', `+${Math.round((t.draw ?? 0) * 100)}%`]]
              : b.kind === 'tickets' || b.kind === 'meeting' || b.kind === 'staff' || b.kind === 'supply' || b.kind === 'reservoir' || b.kind === 'depot'
                ? [...seen, ...(b.kind === 'depot' ? ([['The heap', d.depot?.heap(b) ?? ''], ...resort.depotCover(b.x, b.z).map((c): [string, string] => [c.run.name, c.run.rule === 'path' ? 'kept as a path: left alone' : c.whole ? `all ${metres(c.run.length)} of it` : `${metres(c.to - c.from)} of ${metres(c.run.length)}`]), ['Under its cover', `${money(DEPOT_SUMMER)} a day`]] as [string, string][]) : wage > 0 ? ([['Wages a day', money(wage)]] as [string, string][]) : []), ['Upkeep a day', money(b.cost * 0.0006)]]
              : b.kind === 'parking'
                ? [['Room for', `${resort.waysIn()[0].building === b ? PARKING_MAIN : PARKING_MORE} day visitors`], ...seen, ['Wages a day', money(t.staffPerDay)], ...(b.drive && b.drive.length > 160 ? ([['Road in', metres(b.drive.length)]] as [string, string][]) : []), ['Upkeep a day', money(b.cost * 0.0006)]]
              : b.kind === 'patrol'
                ? [['Longest wait on any run', `${Math.round(resort.slowestRescue().minutes)} min`], ['Helicopter after', `${HELICOPTER_AFTER} min`], ...seen, ['Wages a day', money(t.staffPerDay)]]
                : b.kind === 'garage'
                  ? [['Lost to driving', `${resort.groomTravel().toFixed(1)} ha a night`], ['Without it', `${resort.groomTravel(undefined, b.id).toFixed(1)} ha a night`], ['Upkeep a day', money(b.cost * 0.0006)]]
                  : b.kind === 'blast'
                    ? [...seen, ['Paths over the resort', String(overResort().length)], ['Within its reach', String(overResort().filter((q) => Math.hypot(q.x - b.x, q.z - b.z) <= BLAST_REACH).length)], ['Shots this winter', String(resort.avalanches.shots)], ['A shot', `€ ${SHOT_COST}`], ['Wages a day', money(t.staffPerDay)]]
                    : [['Lift upkeep', `${money((eco?.liftUpkeep ?? 0) * (resort.hasWorkshop ? 1 - WORKSHOP_SAVING : 1))} a day`], ['Saved', `${money(b.open ? (eco?.liftUpkeep ?? 0) * WORKSHOP_SAVING : 0)} a day`], ['Wages a day', money(t.staffPerDay)]];
        const info: Partial<Record<BuildingKind, string>> = {
          apres: 'People on their way home stop for a drink if they pass it. It does best where the busiest runs end.',
          rink: 'Open while there is ice: in winter. Whoever skates has walked past its door: people on foot, guests in your beds most of all, and skiers when their day is done. It earns where they pass.',
          spa: 'Open all year. People come in as they pass its door: guests in your beds most of all, skiers when their day is done, and more of everyone in rain and bitter cold.',
          view: 'People step out on it from the station, the run or the path beside it: on a skiing day those who rode up on foot to look (a chairlift or gondola has to lead there), in summer the walkers, and a few skiers. The wider the view and the clearer the day, the more step out.',
          lido: 'Open from the first day of summer to the last. Walkers who pass it stop for a swim, guests in your beds most of all; the brighter the day, the fuller the beach. In winter it is shut and costs only its upkeep.',
          ropes: 'Open in summer. People on foot who pass its hut go in for a morning, and more of those who stay the night. In winter it is shut and costs only its upkeep.',
          coaster: 'Runs all year, fullest in summer. Of the people on foot who pass it about one in seven takes a ride, more of the guests in your beds, and a few skiers. A sled sets off only with someone in it.',
          zip: 'Runs all year, busiest in summer. A dear minute for some of those who pass its tower; nobody is on the wire while nobody has come.',
          ferrata: 'Open in summer, for the sure-footed among the walkers who pass its foot: few come, and it costs little to keep. In winter it is shut.',
          launch: 'Passengers fly on fine days with little wind: a few of the people who pass the ramp, at a price. Every wing in the air is someone who paid to fly, and it is seen from all over the valley.',
          patrol: `Someone hurt waits for the patrol where they fell. From here it skis down in minutes; from the village it has to climb. After ${HELICOPTER_AFTER} minutes a helicopter is called, which costs ${money(HELICOPTER_COST)} and is talked about.`,
          garage: 'Runs more than a kilometre from the village or a garage cost the snowcats part of the night in driving: up to twice the work four kilometres out.',
          tickets: `People who start the day within a walk of it are in a better mood for it, and about one in six takes a locker at € ${LOCKER_FEE}. One hall serves one way in.`,
          kinder: `Open in winter. Families who pass its gate bring their children: beginners most of all, and more of those who stay the night. A tenth more beginners come to the resort for it; with a conveyor lift starting within ${BASE_NEAR} m, a sixth more.`,
          meeting: `While the ski school is open it sells about ${Math.round(MEETING_LESSONS * 100)} % more lessons. One meeting place is enough.`,
          reservoir: `The cannons' snow costs ${Math.round((1 - RESERVOIR_COST) * 100)} % less and comes a quarter faster, on every run. In summer it is a bathing pond: on a bright day a few of the walkers who pass it swim.`,
          depot: `Its heap is spread by snowcat on the stretch of every run within ${DEPOT_REACH} m: ${DEPOT_SNOW} cm of hard-packed snow, with cannons there or without. By rule that happens on a freezing morning in autumn (how many it waits for is yours to say, here or under Open and shut), on the first morning of winter if the frost has not come, or only on your word. A run that lies wholly within reach can then be skied on a green mountain; one that reaches further needs snow of its own on the rest. Spread while it is warm, the snow goes within days. The next heap is built when the winter ends.`,
          staff: `Every wage in the resort is ${Math.round((1 - STAFF_HOUSE) * 100)} % lower while it is open: lift crews, huts, hotels, the office. A second one saves nothing more.`,
          supply: 'Goods for the houses up the mountain go up in full loads: by lift for half the cost of bringing them, by snowcat for two thirds, by helicopter for three quarters.',
          bridge: 'People walk out on it for the drop under their feet: walkers who pass it most of all, in winter those who rode up on foot to look, and a few skiers. The deeper the gully, the more come.',
          chapel: 'Nobody pays. Walkers who pass it stop, it brings a few more of them to the resort, and the beds fill a little better for a place with a chapel on its summit.',
          igloo: 'Sixteen beds at a high price, in winter. It stands while the snow lies deep; a thaw takes it, and it is built again, at a cost, when the snow and the frost are back.',
          workshop: 'One workshop serves every lift. A second one saves nothing more.',
          parking:
            resort.waysIn()[0].building === b
              ? 'Where the resort begins. Visitors park here, walk to a lift station within a few hundred metres, and have to be able to ski back down to it at the end of the day. Moving it moves the start of the resort.'
              : 'A way in of its own. People who leave the car here start and end the day here: they walk to a lift station within about 330 m, and a run has to bring them back down. The ski bus joins it to the village and the other car parks (Running the resort, Getting here). When every place is taken the rest drive on; people who sleep in the village need none.',
          blast: `The team shoots the slopes over the resort that have reached the level you set: at dawn, and every two hours after that, day and night, so that a snowfall cannot load them behind its back. Up to ${BLAST_SHOTS} a round, within ${(BLAST_REACH / 1000).toFixed(1)} km. Shot early, a slope lets go a small slide or none, and the piste is cleared within four hours (by ten after the dawn round). “Considerable” keeps the slopes from getting to “high” at all: more shots, and hardly a rope or a buried piste. “High” saves shots, and small slides come down onto the runs. “Moderate” adds a wider sweep at dawn only.`,
        };
        return {
          title: b.name,
          hint: t.name,
          about: t.blurb,
          state: eco ? ((hs) => ({ tint: STATE_HEX[hs.key], text: cap(hs.text) }))(houseState(b, eco)) : undefined,
          main: 'open',
          // (the figures of the day come first in the list: the first four of them)
          keys: stats.slice(0, 4).map((s) => s[0]),
          stats,
          notes,
          facts: [
            info[b.kind] ?? (food ? 'Cheap prices fill the terrace and please people; dear ones earn more a head but put some off.' : 'Its guests ski every day of their stay: they are on the snow first thing, whatever the weather.'),
            ...place.map((n) => `${n}.`),
            ...(fitted.length && !adding ? [`Added to it: ${fitted.join(', ')}.`] : []),
          ],
          info: [
            ...(adding ? [`${EXTRAS[adding.extra].name}. ${EXTRAS[adding.extra].blurb}${adding.extra === 'carpark' ? ` Room for the cars of ${GARAGE_PLACES[b.kind] ?? 0} day visitors.` : ''}`] : []),
            ...(serving ? [serving.service === 'self' ? 'Self-service: a counter and trays. Lunch takes a third less time, so the tables turn over faster; the crew is a fifth smaller; a guest spends a tenth less and remembers it a little less fondly.' : 'At the table: waiters, a longer lunch, a bigger bill.'] : []),
          ],
          controls: [
            { id: 'open', label: 'Open', kind: 'choice', value: b.open ? 'on' : 'off', options: [{ value: 'on', label: 'By rule', title: 'Open in its season, on a day when somebody can get to it' }, { value: 'off', label: 'Shut', title: 'Closed, and nobody is paid to mind it' }] },
            ...(t.spend > 0 ? ([{ id: 'prices', label: 'Prices', group: 'Operate', kind: 'choice', value: String(b.price), options: PRICE_NAMES.map((n, i) => ({ value: String(i), label: n })) }] as CardControl[]) : []),
            // how it serves, and what has been or can be added: each waits for its button
            ...(SERVED.includes(b.kind) ? ([{ id: 'service', label: 'Service', group: 'Operate', kind: 'choice', value: serving ? serving.service : (b.service ?? 'table'), options: [{ value: 'table', label: 'At the table' }, { value: 'self', label: 'Self-service' }] }] as CardControl[]) : []),
            ...extrasFor(b.kind)
              .filter((x) => x !== 'dorm' || b.supply !== 'road')
              .map((x): CardControl => {
                const on = adding?.extra === x ? adding.on : hasExtra(b, x);
                return { id: `extra:${x}`, label: EXTRAS[x].name, group: 'Fit it out', kind: 'choice', value: on ? 'on' : 'none', options: hasExtra(b, x) ? [{ value: 'on', label: 'Added' }, { value: 'none', label: 'Take out' }] : [{ value: 'none', label: 'No' }, { value: 'on', label: `Add · ${money(extraCost(b.kind, x))}` }] };
              }),
            ...(b.kind === 'depot' ? ([{ id: 'depotAt', label: 'Spread the heap', group: 'Operate', kind: 'choice', value: String(resort.rules.depot), options: DEPOT_AT.map((n) => ({ value: String(n), label: n > 0 ? `${n} frost${n === 1 ? '' : 's'}` : n === 0 ? 'Winter' : 'By hand', title: n > 0 ? `After ${n} freezing morning${n === 1 ? '' : 's'} at the heap, from the end of summer on` : n === 0 ? 'On the first morning of winter' : 'Only when you press "Spread the heap now"' })) }] as CardControl[]) : []),
            ...(b.kind === 'blast' ? ([{ id: 'blastFrom', label: 'Shoot from', group: 'Operate', kind: 'choice', value: String(resort.avalanches.threshold), options: [2, 3, 4].map((n) => ({ value: String(n), label: DANGER_WORDS[n][0].toUpperCase() + DANGER_WORDS[n].slice(1) })) }] as CardControl[]) : []),
          ],
          actions: [
            ...(adding ? [{ id: 'staged', label: adding.on ? `Add the ${EXTRAS[adding.extra].name.toLowerCase()} · ${money(extraCost(b.kind, adding.extra))}` : `Take out the ${EXTRAS[adding.extra].name.toLowerCase()} · ${money(extraCost(b.kind, adding.extra) * SALVAGE)} back`, primary: true } as CardAction, { id: 'unstage', label: 'Not now' } as CardAction] : []),
            ...(serving ? [{ id: 'staged', label: `Refit for ${serving.service === 'self' ? 'self-service' : 'table service'} · ${money(serviceCost(b.kind))}`, primary: true } as CardAction, { id: 'unstage', label: 'Not now' } as CardAction] : []),
            ...(b.kind === 'depot' && d.depot?.ready(b) ? ([{ id: 'spread', label: 'Spread the heap now' }] as CardAction[]) : []),
            { id: 'move', label: `Move · ${money(resort.moveCost(b.kind))}` },
            { id: 'demolish', label: 'Remove building', danger: true },
          ],
        };
      }
    }
    const byClass = DIFFICULTIES.map((name, c) => [name, resort.runs.filter((r) => r.cls === c).length] as const).filter((x) => x[1] > 0);
    const km = resort.runs.reduce((a, r) => a + r.length, 0) / 1000;
    return {
      title: 'Your resort',
      idle: true,
      hint: 'Pick a tool on the left to build. Click a run, a lift or a building to see its numbers.',
      stats: [
        ['Runs', resort.runs.length ? byClass.map((x) => `${x[1]} ${x[0]}`).join(', ') : 'none yet'],
        ['Piste length', `${km.toFixed(1)} km`],
        ['Lifts', String(resort.lifts.length)],
        ['Uphill capacity', `${resort.lifts.reduce((a, l) => a + l.capacity, 0).toLocaleString('en')} / h`],
        ...(d.insight?.resort() ?? []),
      ],
      issues: [d.insight?.alert?.() ?? ''].filter(Boolean),
      info: [d.insight?.goal?.() ?? ''].filter(Boolean),
      actions: [{ id: 'reset', label: performance.now() < resetArmed ? 'Really start over?' : 'Start over', danger: performance.now() < resetArmed }],
    };
  };

  const refresh = () => {
    if (selected && !(selected.kind === 'run' ? allPaths() : selected.kind === 'lift' ? resort.lifts : resort.buildings).some((x) => x.id === selected!.id)) selected = null;
    if (tool === 'run') {
      const pts = run.points.slice();
      if (hover.ok) pts.push(hover.x, hover.z);
      runPlan = pts.length >= 4 ? (run.trail ? resort.planTrail(pts, run.track) : resort.planRun(pts, run.width)) : null;
      benchPlan = runPlan && !run.trail && run.bench && !runPlan.issues.length ? resort.benchEstimate(runPlan) : null;
      overlays.showRun(runPlan, pts);
    } else if (tool === 'lift' && lift.station >= 0) {
      const l = stationOf();
      stationPlan = l && hover.ok ? planOn(l, hover.x, hover.z) : null;
      liftPlan = stationPlan?.plan ?? null;
      overlays.showLift(liftPlan);
    } else if (tool === 'lift') {
      const pts = lift.pts.slice();
      if (hover.ok) pts.push({ x: hover.x, z: hover.z });
      // once a mid-station is in, the order of the stations is the order they were clicked
      liftPlan = pts.length >= 2 ? resort.planLift(lift.type, pts, lift.pts.length > 1, true) : null;
      overlays.showLift(liftPlan);
    } else if (tool === 'building') {
      buildingPlan = hover.ok ? planHouse(hover.x, hover.z) : null;
      d.onBuildingPreview?.(buildingPlan, building.moving);
    } else if (tool === 'grade') {
      gradePlan = gradeA && hover.ok ? resort.planGrade(gradeA, { x: hover.x, z: hover.z }, gradeWidth / 2) : null;
      overlays.showGrade(gradePlan);
    } else if (tool === 'inspect') {
      const r = selected?.kind === 'run' ? resort.pathById(selected.id) : null;
      const l = selected?.kind === 'lift' ? resort.lifts.find((x) => x.id === selected!.id) : null;
      // the stretch chosen for snow cannons, or the one they stand on, shows in pale blue
      const st = r && r.rule !== 'path' && (r.cannons || (gunPlan && gunPlan.id === r.id)) ? stretchOf(r) : null;
      overlays.showRun(r ?? null, [], st ? { i0: Math.round(st.from / RUN_STEP), i1: Math.round(st.to / RUN_STEP) } : undefined);
      overlays.showLift(l ?? null);
    }
    ui.render(model());
    ui.setUndo(resort.undoLabel);
  };

  const last = { x: 0, z: 0, ok: false, snap: null as Run | null };
  let armedShown = false;
  const update = (dt: number) => {
    if (armed) {
      // a plan waiting for its second tap stays where it was put, wherever the finger goes next
      snapRun = null;
      hover.x = armed.x;
      hover.z = armed.z;
      hover.ok = true;
    } else hover.ok = pointer.inside && !ui.hovering && aim(pointer.x, pointer.y);
    if (hover.ok !== last.ok || snapRun !== last.snap || (hover.ok && Math.hypot(hover.x - last.x, hover.z - last.z) > 0.6)) {
      last.x = hover.x;
      last.z = hover.z;
      last.ok = hover.ok;
      last.snap = snapRun;
      if (tool !== 'inspect') dirty = true;
    }
    if (BRUSHES.includes(tool)) {
      U.brush.value.set(hover.x, hover.z, brush.radius, hover.ok ? 1 : 0);
      if (painting && hover.ok) {
        const s = brush.strength / 100;
        const amount = tool === 'raise' || tool === 'lower' ? (1 + s * 11) * dt : Math.min(1, (0.6 + s * 6) * dt);
        resort.brush(tool as BrushKind, hover.x, hover.z, brush.radius, amount, levelTo);
        dirty = true;
        // the diggers stop when the money runs out
        if (eco && resort.strokeVolume() * EARTH_COST > eco.spendable) {
          endStroke();
          ui.toast('The earthworks stopped: the money has run out');
        }
      }
    } else if (tool === 'grade' && !gradeA) {
      U.brush.value.set(hover.x, hover.z, gradeWidth / 2, hover.ok ? 1 : 0);
    } else if (tool === 'run' && snapRun && hover.ok) {
      // a ring on the piste where the new run will join it
      U.brush.value.set(hover.x, hover.z, Math.max(9, snapRun.width * 0.24), 1);
    } else if (tool === 'building') {
      // the ground the building would take
      U.brush.value.set(hover.x, hover.z, BUILDING_TYPES[building.kind].radius, hover.ok ? 1 : 0);
    } else if (tool === 'inspect' && selected?.kind === 'building') {
      const b = resort.buildings.find((x) => x.id === selected!.id);
      if (b) U.brush.value.set(b.x, b.z, BUILDING_TYPES[b.kind].radius + 3, 1);
      else U.brush.value.w = 0;
    } else U.brush.value.w = 0;

    // the "really start over?" button falls back by itself
    const resetting = performance.now() < resetArmed;
    if (resetting !== armedShown) {
      armedShown = resetting;
      dirty = true;
    }
    // live figures on the card are brought up to date about once a second
    liveAt -= dt;
    if (liveAt <= 0) {
      liveAt = 1;
      if (d.insight && tool === 'inspect' && !ui.hovering) dirty = true;
    }
    if (dirty) {
      dirty = false;
      refresh();
      if (armedTell) {
        armedTell = false;
        const p = tool === 'building' ? buildingPlan : tool === 'lift' ? liftPlan : tool === 'grade' ? gradePlan : null;
        if (p?.issues.length) ui.toast(p.issues[0]);
      }
    }
    // planning tints fade in with the tools and out again
    const ease = Math.min(1, dt * 6);
    U.runMap.value += ((tool !== 'inspect' || mapMode || selected ? 1 : 0) - U.runMap.value) * ease;
    // (a view that fades out is put out for good once nothing of it can be seen: while none is up
    // the ground is drawn with a material that does not work the views out at all)
    const fadeTo = (u: { value: number }, on: boolean) => {
      u.value += ((on ? 1 : 0) - u.value) * ease;
      if (!on && u.value < 0.002) u.value = 0;
    };
    fadeTo(U.slopeMap, mapMode === 'slope');
    fadeTo(U.windMap, mapMode === 'wind');
    fadeTo(U.trafficMap, mapMode === 'traffic');
    fadeTo(U.contours, mapMode === 'slope' || mapMode === 'snow' || mapMode === 'danger' || mapMode === 'view');
    fadeTo(U.viewMap, mapMode === 'view');
    fadeTo(U.dangerMap, mapMode === 'danger');
    fadeTo(U.snowMap, mapMode === 'snow');
    U.mapFade.value += ((mapMode ? 1 : 0) - U.mapFade.value) * Math.min(1, dt * 4);
    if (mapMode === 'snow' && d.snow && performance.now() > noteAt) {
      noteAt = performance.now() + 1500;
      ui.setMap('snow', d.snow.note());
    }
    if (mapMode === 'danger' && d.danger && performance.now() > noteAt) {
      noteAt = performance.now() + 1500;
      ui.setMap('danger', d.danger.note());
    }
    if (mapMode === 'wishes' && d.wishes && performance.now() > noteAt) {
      noteAt = performance.now() + 2500;
      ui.setMap('wishes', d.wishes.note());
    }
    if (U.mapFade.value < 0.002) U.mapFade.value = 0;
    // what the ground under the pointer is like, while planning
    if (hover.ok && (mapMode || tool === 'run' || tool === 'lift' || tool === 'grade' || tool === 'building')) {
      const g = resort.groundSlope(hover.x, hover.z);
      const face = g.grade > 0.03 ? `, faces ${FACING[Math.round(((Math.atan2(g.dx, -g.dz) / (Math.PI * 2)) * 8 + 8) % 8) % 8]}` : '';
      const wind = resort.wind.at(hover.x, hover.z);
      if (mapMode === 'snow' && d.snow) ui.setReadout(`${metres(world.heightAt(hover.x, hover.z))}${face} · ${d.snow.at(hover.x, hover.z)}`);
      else if (mapMode === 'view' || tool === 'building') ui.setReadout(`${metres(world.heightAt(hover.x, hover.z))} · ${percent(g.grade)}${face} · ${resort.scenery.describe(hover.x, hover.z)}`);
      else if (mapMode === 'danger' && d.danger) ui.setReadout(`${metres(world.heightAt(hover.x, hover.z))} · ${percent(g.grade)}${face} · ${d.danger.at(hover.x, hover.z)}`);
      else if (mapMode === 'wishes' && d.wishes) ui.setReadout(d.wishes.at(hover.x, hover.z));
      else ui.setReadout(`${metres(world.heightAt(hover.x, hover.z))} · ${percent(g.grade)} ${DIFFICULTIES[gradeClass(g.grade)]} ground${face} · wind ×${wind.toFixed(1)}`);
    } else if (!ui.hovering || !(mapMode || tool === 'run' || tool === 'lift' || tool === 'grade' || tool === 'building')) ui.setReadout('');
    // (with the pointer on a window the last reading stays: taking it away would resize the window under the pointer)
    overlays.update(camera);
  };

  ui.setTool(tool);
  ui.setMap('');
  return {
    ui,
    get tool() {
      return tool;
    },
    setTool,
    update,
    select(kind: 'run' | 'lift' | 'building', id: number) {
      setTool('inspect');
      selected = { kind, id };
      dirty = true;
    },
    get mapMode() {
      return mapMode;
    },
    showMap(id: string) {
      if (mapMode !== id) setMap(id);
    },
    // for checks from the console
    get debug() {
      return { lift: { type: lift.type, pts: lift.pts.slice(), bend: lift.bend }, gradeA, hover: { ...hover }, pointer: { ...pointer }, points: run.points.slice(), selected, painting, mapMode };
    },
  } as Builder;
}
