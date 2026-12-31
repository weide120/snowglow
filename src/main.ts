import * as THREE from 'three/webgpu';
import { MapControls } from 'three/addons/controls/MapControls.js';
import { createSound } from './audio/sound';
import { createMusic } from './audio/music';
import { mountainName } from './gen/names';
import { scatterWorld } from './gen/scatter';
import { SHAPES, SHAPE_ALL, ShapeId, generateWorld, seedFor } from './gen/terrain';
import { REAL_MAPS, REAL_REGIONS, loadReal, realById, realBySeed, realClimate, realCredit, realLie } from './gen/real';
import { QUALITY, QualityName, defaultQuality } from './quality';
import { createAnimals } from './render/animals';
import { createBuildings } from './render/village';
import { createTradeSigns } from './render/tradeSigns';
import { houseLocal, houseParts } from './gen/houses';
import { createRoad } from './render/road';
import { createTracks } from './render/tracks';
import { createTrails } from './render/trails';
import { createGliders } from './render/gliders';
import { createRides } from './render/rides';
import { POSE } from './sim/people';
import type { Lot } from './render/driving';
import { roadState } from './render/tarmac';
import { createTraffic } from './render/traffic';
import { createVillagers } from './render/villagers';
import { createVillageYard } from './render/villageYard';
import { createSmoke } from './render/smoke';
import { Environment } from './render/environment';
import { createForest } from './render/forest';
import { createGrass } from './render/grass';
import { tune } from './render/tune';
import { createLake } from './render/lake';
import { createLiftViews } from './render/lift';
import { createLodges } from './render/lodges';
import { createMapAids } from './render/mapAids';
import { HorizonShadows, createFogNode } from './render/lighting';
import { createOverlays } from './render/overlays';
import { councilPanel } from './ui/council';
import { createFloodlights } from './render/floodlights';
import { createSnowguns } from './render/snowguns';
import { createRaceView } from './render/race';
import { createWishView } from './render/wishes';
import { createStateView } from './render/states';
import { createRunFeatures } from './render/runFeatures';
import { courseSpot } from './sim/race';
import { racePanel, raceWord } from './ui/race';
import { AIM_HEX, liftGoing, wishAt, wishLines, wishNote } from './ui/wishes';
import { createSlides } from './render/slides';
import { BLAST_AGAIN, BLAST_REACH, DANGER_WORDS, SIZE_WORDS } from './sim/avalanche';
import { createPipeline } from './render/post';
import { createPrecipitation } from './render/precip';
import { createPropMaterial } from './render/props';
import { createRocks } from './render/rocks';
import { createSnowcats } from './render/snowcats';
import { U, sizeFloodMap } from './render/shared';
import { airWarmth, buildPerson, createGuests, createPersonMaterial } from './render/guests';
import { createTerrain } from './render/terrain';
import { createBuilder } from './game/builder';
import { Session, SessionSave, moodWord } from './game/session';
import { CLOSE_HOUR, OPEN_HOUR, SECONDS_PER_HOUR, SPEEDS } from './sim/clock';
import { dayWords } from './sim/management';
import { sumOf } from './sim/economy';
import { Building, BuildingPlan, BUILDING_TYPES, DORM_BEDS, PER_CAR, PER_CAR_SHARED, groundByGrade, Rect, RUN_STEP, Resort, SaveData, seatsOf, servesGuests, SNOW_GOOD, SNOW_MIN, SUNSET_OPEN } from './sim/resort';
import { Network, buildNetwork } from './sim/network';
import { GOAL_ICON, goalsPanel } from './ui/goals';
import { GOALS } from './sim/goals';
import { showHelp } from './ui/help';
import { showSaves } from './ui/saves';
import { PENDING, ResortSave, SaveFile, packSave, readSave, sameShape, shapeOf } from './game/savefile';
import { HudChip, SkyState, createHud } from './ui/hud';
import { showChooser } from './ui/chooser';
import { cashTone, euro, euroShort, financePanel, operationsPanel, showOps } from './ui/money';
import { openingPanel, openingTone, showOpening, skiedToday, stateLines } from './ui/opening';
import { mmss, moodTone, visitorsPanel } from './ui/panels';
import { WEATHER_ICON, deg, skyNow, weatherPanel, weatherTone } from './ui/weather';
import { viewWord } from './sim/scenery';
import { SIGHTS, isSight } from './sim/sights';
import { countPlay } from './count';
import './ui/hud.css';

const params = new URLSearchParams(location.search);

// Installed or not, the built game keeps a copy of itself so it opens without a connection.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
// The mountain: the number in the address, or else the one played last, or else number 7.
// (What the browser keeps is filed under the game's first name, Alpenglow, here and elsewhere:
// resorts saved under it live on.)
const LAST_KEY = 'alpenglow.mountain';
const stored = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const asSeed = (v: string | null): number | null => {
  const n = Math.floor(Number(v));
  return v !== null && v !== '' && Number.isFinite(n) && n >= 0 && n <= 99999 ? n : null;
};
// (a real place is called by name, ?real=kanin; it is remembered as the mountain played last like any other)
const realMap = realById(params.get('real')) ?? (asSeed(params.get('seed')) === null ? realBySeed(Number(stored(LAST_KEY))) : null);
const seed = realMap ? realMap.seed : asSeed(params.get('seed')) ?? asSeed(stored(LAST_KEY)) ?? 7;
const mountain = realMap ? realMap.name : mountainName(seed);
// The first time the game is opened in a browser (no mountain in the address, none played, no resort
// kept), and whenever the menu asks (?choose), the mountain is chosen from a list with a small map of
// each; the game then opens on it, and from then on straight into the mountain played last.
const everPlayed = (): boolean => {
  try {
    if (localStorage.getItem(LAST_KEY) !== null) return true;
    for (let i = 0; i < localStorage.length; i++) if (localStorage.key(i)?.startsWith('alpenglow.resort.')) return true;
  } catch {
    /* nothing is kept here: every visit is a first one */
  }
  return false;
};
const choosing = params.has('choose') || (!params.has('seed') && !params.has('real') && !everPlayed());
if (!choosing && params.get('save') !== '0') {
  try {
    localStorage.setItem(LAST_KEY, String(seed));
  } catch {
    /* not kept, then */
  }
}
const qualityName = (params.get('q') as QualityName) in QUALITY ? (params.get('q') as QualityName) : defaultQuality();
const quality = QUALITY[qualityName];

const loading = document.createElement('div');
loading.className = 'loading';
loading.innerHTML = `<div><b>SNOWGLOW</b><span id="load-step">Raising ${mountain}</span></div>`;
if (!choosing) document.body.appendChild(loading);
const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

async function boot(): Promise<void> {
  // ?gl=1 forces the WebGL2 path, which is also what browsers without WebGPU get
  // (the scene is drawn into pictures of its own and reaches the canvas as one flat sheet: the canvas needs no depth)
  const renderer = new THREE.WebGPURenderer({ antialias: quality.msaa, depth: params.get('depth') === '1', powerPreference: 'high-performance', forceWebGL: params.get('gl') === '1' });
  await renderer.init();
  renderer.setPixelRatio(Math.min(devicePixelRatio, quality.pixelRatio));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  document.getElementById('app')!.appendChild(renderer.domElement);
  await nextFrame();

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, innerWidth / innerHeight, 2, 60000);

  const t0 = performance.now();
  if (realMap) await loadReal(realMap, import.meta.env.BASE_URL);
  const world = generateWorld(seed);
  sizeFloodMap(world.size);
  // (the valley haze lies where this valley is)
  if (realMap) U.fogBase.value = world.village.y;
  const scatter = scatterWorld(world);
  console.log(`[snowglow] world ${Math.round(performance.now() - t0)} ms, trees ${scatter.treeCount}, rocks ${scatter.rockCount}`);

  // The resort: what has been built on this mountain. A saved one is restored; otherwise the
  // generator's suggested first lift and runs are laid out, by the same rules as the player's.
  const resort = new Resort(world, scatter.forestDensity);
  const sound = createSound();
  const music = createMusic();
  // v2: the mountains were reshaped. A resort saved on the old mountain of this number would not
  // fit the new one; it is left where it is in storage, untouched, and a new game starts.
  const SAVE_KEY = `alpenglow.resort.v2.${seed}`;
  const OLD_KEY = `alpenglow.resort.v1.${seed}`;
  const saving = params.get('save') !== '0';
  let restored = false;
  let savedGame: SessionSave | undefined;
  // A save on its way in (from a file or a named copy) takes the place of the one kept here, if it
  // still fits: the mountain of a number may have been reshaped by a later version of the game.
  const shape = shapeOf(world.baseHeights, world.grid);
  let loaded: ResortSave | null = null;
  let loadNote: { text: string; tone: 'good' | 'bad' } | null = null;
  for (const st of [() => sessionStorage, () => localStorage]) {
    try {
      const text = st().getItem(PENDING);
      if (!text) continue;
      st().removeItem(PENDING);
      const r = readSave(text);
      if ('error' in r) loadNote = { text: r.error, tone: 'bad' };
      else if (r.file.seed !== seed) loadNote = { text: `“${r.file.name}” is a resort on another mountain, No. ${r.file.seed}, and was not loaded here`, tone: 'bad' };
      else if (!sameShape(r.file.shape, shape)) loadNote = { text: `“${r.file.name}” could not be loaded: it is from an earlier version of the game, in which ${mountain} had another shape. The resort kept in this browser is untouched`, tone: 'bad' };
      else {
        loaded = r.file.data;
        loadNote = { text: `Loaded “${r.file.name}”`, tone: 'good' };
      }
      break;
    } catch {
      /* no storage: nothing was on its way */
    }
  }
  if (saving || loaded) {
    try {
      const raw = loaded ? null : localStorage.getItem(SAVE_KEY);
      const data = loaded ?? (raw ? (JSON.parse(raw) as SaveData & { game?: SessionSave }) : null);
      if (data && data.v === 1 && data.seed === seed) {
        resort.restore(data);
        savedGame = data.game;
        restored = true;
      }
    } catch (err) {
      console.warn('[snowglow] could not read the saved resort', err);
    }
  }
  if (!restored && params.get('start') !== 'empty') resort.buildStarter();

  // The sky follows the weather. Giving cloud, snow or wind in the address sets it by hand instead
  // (for looking at one kind of sky): then the weather stands still and the menu shows sliders.
  const skyByHand = params.has('cloud') || params.has('snow') || params.has('wind');
  const state: SkyState = {
    cloud: Number(params.get('cloud') ?? 0.42),
    snow: Number(params.get('snow') ?? 0.6),
    wind: Number(params.get('wind') ?? 0.15),
  };
  if (skyByHand) resort.setWind(state.wind * 110);

  // the running game: clock, visitors
  const session = new Session(resort, seed);
  session.weather.frozen = skyByHand;
  session.restore(savedGame);
  if (!restored) session.fitFleet();
  if (params.get('season') === 'summer') session.jumpToSummer();
  if (params.has('time')) session.clock.hour = Number(params.get('time'));
  if (params.has('speed')) session.clock.speed = Math.max(0, Math.min(SPEEDS.length - 1, Number(params.get('speed'))));
  session.warmUp();
  const clock = session.clock;
  const people = session.people;
  const GRADE_NAME = ['green', 'blue', 'red', 'black'];
  // the resort as it hangs together in winter with every run open, for saying on a card what is cut off;
  // worked out again when the lived-in network is (which happens whenever something is built or removed)
  let noteNet: Network | null = null;
  let noteNetFor: Network | null = null;
  /** and as it hangs together in summer, for the trails */
  let summerNote: Network | null = null;
  let summerNoteFor: Network | null = null;
  const summerNet = (): Network => {
    if (people.net.summer) return people.net;
    if (!summerNote || summerNoteFor !== people.net) {
      summerNoteFor = people.net;
      summerNote = buildNetwork(resort, true);
    }
    return summerNote;
  };
  const winterNet = (): Network => {
    if (!noteNet || noteNetFor !== people.net) {
      noteNetFor = people.net;
      noteNet = buildNetwork(resort, false);
    }
    return noteNet;
  };

  const env = new Environment(scene, quality.shadowMap);
  scene.fogNode = createFogNode();

  const terrain = createTerrain(world, scatter);
  scene.add(terrain.group);
  const horizon = new HorizonShadows(world);
  const forest = createForest(world, scatter);
  forest.nearDistance = quality.treeDetail;
  forest.farDistance = quality.treeFar;
  terrain.lodScale = quality.treeFar / 1400;
  scene.add(forest.group);

  // two rings of grass: fine tufts underfoot, coarser ones carrying the meadow further out
  const grassNear = createGrass(world, terrain.textures, { grid: quality.grass, spacing: 0.5, scale: 0.85, hole: 0 });
  const grassFar = createGrass(world, terrain.textures, { grid: quality.grass, spacing: 1.7, scale: 1.7, hole: quality.grass * 0.5 * 0.5 * 0.86 });
  scene.add(grassNear.group, grassFar.group);

  const rocks = createRocks(scatter);
  scene.add(rocks.group, createLake(world, terrain.textures, quality.mirror));
  // trees and boulders standing where the resort has already cut
  const everywhere: Rect = { i0: 0, j0: 0, i1: world.grid - 1, j1: world.grid - 1 };
  forest.refresh(everywhere);
  rocks.refresh(world);

  const propMaterial = createPropMaterial();
  const personMaterial = createPersonMaterial();
  const buildings = createBuildings(world, propMaterial);
  scene.add(buildings.mesh);
  // the lamps, fences and fountain about them, and the smoke of their stoves
  const yard = createVillageYard(world, propMaterial);
  if (yard) scene.add(yard.mesh);
  const smoke = createSmoke(world);
  if (smoke) scene.add(smoke.mesh);
  /** whether the resort has something of its own on a place in the village */
  const taken = (x: number, z: number, r: number): boolean => {
    const k = Math.round((z + world.size / 2) / world.cell) * world.grid + Math.round((x + world.size / 2) / world.cell);
    // (people may walk where a drive or a path is; a fence may not stand there)
    if (world.pisteCover[k] > 0.3 || (r > 0.5 && world.paved[k] > 0.55)) return true;
    for (const b of resort.buildings) if (Math.hypot(b.x - x, b.z - z) < BUILDING_TYPES[b.kind].radius + r) return true;
    for (const l of resort.lifts) for (const e of [l.base, l.top]) if (Math.hypot(e.x - x, e.z - z) < 14 + r) return true;
    return false;
  };
  // the signs and wares of the trades villagers take up in those houses
  const tradeSigns = createTradeSigns(world, propMaterial);
  scene.add(tradeSigns.mesh);
  const road = createRoad(world, propMaterial);
  if (road) scene.add(road.group);
  const traffic = createTraffic(world);
  if (traffic) scene.add(traffic.group);
  const villagers = createVillagers(world, personMaterial);
  if (villagers) scene.add(villagers.group);
  // now that the buildings stand, the ground under them is off limits
  resort.refreshLocks();
  const lifts = createLiftViews({
    material: propMaterial,
    riderMaterial: personMaterial,
    seated: buildPerson('seated', false),
    standing: buildPerson('stand', false),
    seatedFine: buildPerson('seated'),
    standingFine: buildPerson('stand'),
    seatedFar: buildPerson('seatedFar'),
    standingFar: buildPerson('far'),
    farAt: quality.guestDetail,
    fineAt: quality.guestDetail * 0.17,
    groundAt: (x, z) => world.heightAt(x, z),
    stateOf: (id) => people.lifts.get(id),
  });
  lifts.sync(resort.lifts);
  scene.add(lifts.group);
  // the huts and lodges the player has built
  const lodges = createLodges(propMaterial);
  lodges.sync(resort.buildings);
  scene.add(lodges.group);
  const mapAids = createMapAids(world);
  scene.add(mapAids.mesh);
  terrain.setWind((x, z) => resort.wind.at(x, z));
  U.windDir.value.set(resort.wind.dirX, resort.wind.dirZ);
  // what skis, boards and boots leave in the snow
  const tracks = createTracks(world);
  scene.add(tracks.group);
  const under = { deep: 0, run: -1 };
  const guests = createGuests(world, people, personMaterial, { near: quality.guestDetail, cap: quality.guests }, {
    tracks,
    under(g) {
      const run = g.edge?.kind === 'run' ? g.edge.run : null;
      under.run = run ? run.id : -1;
      if (run) {
        // on a piste: deep where fresh snow lies on it, a scratch in what the snowcats have rolled; nothing where it is bare
        const i = Math.min(run.count - 1, Math.floor(g.s / RUN_STEP));
        under.deep = run.trail || run.use !== 'ski' || run.bare?.[i] ? 0 : 0.26 + 0.74 * Math.min(1, Math.max(0, run.powder - 1) / 7);
      } else {
        // beside them: as deep as it lies, and softer when it is new; in the village the lanes are trodden
        const w = session.weather;
        const near = Math.hypot(g.x - world.village.x, g.z - world.village.z) < world.village.r;
        const cm = near ? 0 : resort.snow.depthAt(w, g.x, g.z);
        under.deep = cm < 8 ? 0 : Math.min(1, 0.5 + cm / 120 + resort.snow.freshAt(w, g.x, g.z) / 25);
      }
      return under;
    },
  });
  /** how each run lay when last looked at: a surface suddenly better is the snowcats' work */
  const lay = new Map<number, number>();
  scene.add(guests.group);
  const overlays = createOverlays(world);
  overlays.setMarkers(resort.runs, propMaterial);
  // land the council keeps closed is drawn on the mountain while it sits
  session.council.onParcels = () => overlays.setParcels(session.council.on ? session.council.parcels : []);
  session.council.onParcels();
  scene.add(overlays.group);
  // floodlight masts along the runs lit for night skiing, and the light they throw on the snow
  const floodlights = createFloodlights(world, propMaterial);
  scene.add(floodlights.group);
  floodlights.sync(resort.runs);
  // snow guns along the runs that have cannons, and the plumes they throw while they work
  const snowguns = createSnowguns(world, propMaterial);
  scene.add(snowguns.group);
  snowguns.sync(resort.runs);
  const runFeatures = createRunFeatures(world, propMaterial);
  scene.add(runFeatures.group);
  // a race day: the racers, the crowd, the flags and the podium
  const raceView = createRaceView(world, personMaterial, propMaterial);
  scene.add(raceView.group);
  // the map of where people are heading: lines from the stations to the places they went
  const wishView = createWishView(world);
  scene.add(wishView.group);
  let wishAtTime = 0;
  let wishScale = 1;
  // the map of what is open and shut: every run, lift and house in the colour of what it is today
  const stateView = createStateView(world);
  scene.add(stateView.group);
  let stateAt = 0;
  let stateScale = 1;
  runFeatures.sync(resort.runs);
  // summer trails on the ground, and the line the bikes wear down a piste given to them
  const trails = createTrails(world, propMaterial);
  scene.add(trails.group);
  trails.sync(resort);
  trails.setSummer(resort.walking);
  // paragliders over the valley, from the launches that stand open
  const gliders = createGliders(world, propMaterial);
  scene.add(gliders.group);
  // the rail of a coaster and the wires of a zip line, where they really run, with sleds and riders on them
  const rides = createRides(world, propMaterial);
  scene.add(rides.group);
  let groundGen = 0;
  /** where the cows stand on the pistes rested for the summer: a few every hundred and fifty metres down each */
  const restedSpots = (): { x: number; z: number }[] => {
    const out: { x: number; z: number }[] = [];
    for (const r of resort.runs) {
      if (r.summerUse !== 'rest' || r.count < 8) continue;
      for (let i = 6; i < r.count - 4; i += 25) {
        const side = ((i / 25) % 2 ? 1 : -1) * Math.max(0, r.width / 2 - 9) * 0.6;
        const j = Math.min(r.count - 1, i + 1);
        const tx = r.line[j * 3] - r.line[i * 3];
        const tz = r.line[j * 3 + 2] - r.line[i * 3 + 2];
        const tl = Math.hypot(tx, tz) || 1;
        out.push({ x: r.line[i * 3] - (tz / tl) * side, z: r.line[i * 3 + 2] + (tx / tl) * side });
      }
    }
    return out;
  };
  // avalanches: the powder cloud coming down and the heap it leaves
  const slides = createSlides(world);
  scene.add(slides.group);

  // Changes to the resort are collected and applied once per frame.
  let layersDirty: Rect | null = null;
  let coverDirty: Rect | null = null;
  let runsDirty = false;
  let liftsDirty = false;
  let lodgesDirty = true;
  /** the roads in to the car parks want drawing again; and the car park being placed, whose road is shown before it is built */
  let spursDirty = true;
  let runsStamp = 0;
  /** the car parks in the order their roads were drawn */
  let parkOrder: number[] = [];
  /** the cars: when the car parks were last counted, how many came by each way in, who is near a road */
  let gateAt = 0;
  const gateIn = new Map<number, number>();
  let carsBelow = 0;
  const walkersBy: number[] = [];
  const planned: { plan: BuildingPlan | null; moving: number } = { plan: null, moving: -1 };
  let saveAt = 0;
  let windAt = 0;
  let undoDepth = resort.undoDepth;
  /** what is skied and what is walked has changed: the trails are drawn again */
  let usesDirty = false;
  /** what the wind's and the snow's fields were last worked out for: the count of ground changes, and a sum over the felled forest */
  let fieldsFor = '';
  const fieldsOf = (): string => {
    const c = world.cleared;
    let h = 2166136261;
    for (let i = 0; i < c.length; i++) if (c[i]) h = Math.imul(Math.imul(h ^ i, 16777619) ^ c[i], 16777619);
    return groundGen + ':' + (h >>> 0);
  };
  resort.on((e) => {
    if (e.kind === 'heights') {
      terrain.updateHeights(e.rect);
      mapAids.invalidate();
      groundGen++;
    }
    else if (e.kind === 'layers') layersDirty = layersDirty ? { i0: Math.min(layersDirty.i0, e.rect.i0), j0: Math.min(layersDirty.j0, e.rect.j0), i1: Math.max(layersDirty.i1, e.rect.i1), j1: Math.max(layersDirty.j1, e.rect.j1) } : { ...e.rect };
    else if (e.kind === 'cover') coverDirty = coverDirty ? { i0: Math.min(coverDirty.i0, e.rect.i0), j0: Math.min(coverDirty.j0, e.rect.j0), i1: Math.max(coverDirty.i1, e.rect.i1), j1: Math.max(coverDirty.j1, e.rect.j1) } : { ...e.rect };
    else if (e.kind === 'runs') {
      runsDirty = true;
      // (a road in goes under a piste laid across it: its strip is cut again)
      runsStamp++;
      spursDirty = true;
    }
    else if (e.kind === 'lifts') liftsDirty = true;
    else if (e.kind === 'uses') usesDirty = true;
    else if (e.kind === 'buildings') lodgesDirty = true;
    else if (e.kind === 'history') {
      // something went up, or came down again
      const depth = resort.undoDepth;
      if (depth !== undoDepth) sound.play(depth > undoDepth ? 'build' : 'undo');
      undoDepth = depth;
      saveAt = performance.now() + 500;
      windAt = performance.now() + 900;
    }
  });
  const applyResortChanges = () => {
    if (layersDirty) {
      terrain.updateLayers(layersDirty);
      forest.refresh(layersDirty);
      rocks.refresh(world);
      const at = (k: number): number => k * world.cell - world.size / 2;
      tracks.forget(at(layersDirty.i0) - 4, at(layersDirty.j0) - 4, at(layersDirty.i1) + 4, at(layersDirty.j1) + 4);
      layersDirty = null;
    }
    if (coverDirty) {
      terrain.updateCover(coverDirty);
      coverDirty = null;
    }
    if (runsDirty) {
      overlays.setMarkers(resort.runs, propMaterial);
      floodlights.sync(resort.runs);
      snowguns.sync(resort.runs);
      runFeatures.sync(resort.runs);
      trails.sync(resort);
      animals.setRested(restedSpots());
      runsDirty = false;
    }
    if (liftsDirty) {
      lifts.sync(resort.lifts);
      liftsDirty = false;
    }
    if (lodgesDirty) {
      lodges.sync(resort.buildings);
      gliders.sync(resort.buildings.filter((b) => b.kind === 'launch' && b.open));
      lodgesDirty = false;
      // the drive in from the valley road follows the car park
      spursDirty = true;
    }
    if (spursDirty) {
      spursDirty = false;
      // (and the road to a car park that is being placed, drawn before it is paid for)
      const parks = resort.buildings.filter((b) => b.kind === 'parking' && b.id !== planned.moving);
      parkOrder = parks.map((b) => b.id);
      gateAt = 0;
      const list = parks.map((park) => ({ x: park.x, y: park.y, z: park.z, rot: park.rot, r: BUILDING_TYPES.parking.radius, line: park.drive?.line }));
      if (planned.plan?.kind === 'parking' && planned.plan.drive) list.push({ x: planned.plan.x, y: planned.plan.y, z: planned.plan.z, rot: planned.plan.rot, r: BUILDING_TYPES.parking.radius, line: planned.plan.drive.line });
      road?.setSpurs(list, runsStamp);
    }
    // (rails and wires follow the ground: built again when it has been moved under them)
    rides.sync(resort.buildings, groundGen);
    // (the road has its banks of ploughed snow while snow lies in the village; the trails are redrawn when what is open has changed)
    road?.setSummer(resort.snow.depthAt(session.weather, world.village.x, world.village.z) < 3);
    if (usesDirty) {
      usesDirty = false;
      trails.sync(resort);
    }
    trails.setSummer(resort.walking);
    if (windAt && performance.now() > windAt) {
      // felled forest and moved ground change where the wind gets in
      windAt = 0;
      // (both are made of the ground's heights and of where forest stands, and of nothing else: a price or a
      // switch leaves them as they were)
      const made = fieldsOf();
      if (made !== fieldsFor || !tune.fieldsOnChange) {
        fieldsFor = made;
        resort.wind.rebuild();
        resort.snow.rebuild();
        terrain.setWind((x, z) => resort.wind.at(x, z));
      }
    }
    if (saveAt && performance.now() > saveAt) save();
  };
  let saveOff = false;
  const save = () => {
    saveAt = 0;
    if (!saving || saveOff) return;
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify({ ...resort.serialize(), game: session.serialize() }));
    } catch (err) {
      console.warn('[snowglow] could not save the resort', err);
    }
  };
  // the game is also saved when the page is left, so the calendar carries on where it was
  addEventListener('pagehide', save);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') save();
  });

  const animals = createAnimals(world, scatter);
  scene.add(animals.group);
  const afoot: { x: number; z: number; speed: number }[] = [];
  animals.setRested(restedSpots());
  const snowcats = createSnowcats(world, resort, session.grooming, propMaterial);
  scene.add(snowcats.group);

  const post = createPipeline(renderer, scene, camera, { tone: params.get('tm') ?? 'agx', bloom: quality.bloom, ao: quality.ao && params.get('ao') !== '0', shafts: params.get('shafts') === '0' ? 0 : quality.shafts });

  const controls = new MapControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  // a little past horizontal, so from the ground you can look up at the peaks
  controls.maxPolarAngle = Math.PI * 0.57;
  controls.minDistance = 6;
  controls.maxDistance = 9000;
  controls.zoomToCursor = true;
  controls.rotateSpeed = 0.6;

  // The orbit pivot is always the ground straight ahead. Without this, zooming in leaves the
  // pivot far away and a small drag swings the camera right across the valley.
  const aheadDir = new THREE.Vector3();
  const aheadHit = new THREE.Vector3();
  /** First point where the view axis meets the terrain, or false if it looks at the sky. */
  const groundAhead = (out: THREE.Vector3): boolean => {
    camera.getWorldDirection(aheadDir);
    const o = camera.position;
    let t = 0;
    for (let i = 0; i < 220 && t < 30000; i++) {
      const x = o.x + aheadDir.x * t;
      const y = o.y + aheadDir.y * t;
      const z = o.z + aheadDir.z * t;
      const gap = y - world.heightAt(x, z);
      if (gap < 0.4) {
        out.set(x, y, z);
        return true;
      }
      t += Math.max(1.2, gap * 0.55);
    }
    return false;
  };
  const reanchor = () => {
    const current = camera.position.distanceTo(controls.target);
    let d = groundAhead(aheadHit) ? camera.position.distanceTo(aheadHit) : Math.min(500, Math.max(60, current));
    d = Math.max(controls.minDistance + 2, d);
    controls.target.copy(camera.position).addScaledVector(aheadDir, d);
  };
  controls.addEventListener('start', reanchor);

  const setView = (px: number, py: number, pz: number, tx: number, ty: number, tz: number, reach = 0) => {
    camera.position.set(px, py, pz);
    controls.target.set(tx, ty, tz);
    if (reach > 0) {
      // orbit about a point just ahead of the camera, so the view direction is kept exactly
      const d = controls.target.clone().sub(camera.position);
      controls.target.copy(camera.position).addScaledVector(d.normalize(), reach);
    }
    controls.update();
  };
  /** Named camera positions used for look-dev and screenshots. */
  const shot = (name: string): void => {
    const H = (x: number, z: number) => world.heightAt(x, z);
    const v = world.village;
    // the way up the mountain side behind the village, and the way along the valley
    const up = world.uphill;
    const al = { x: -up.z, z: up.x };
    if (name === 'forest') {
      // standing at the edge of the upper run, looking across it into the trees and down the valley
      const p = resort.runs.slice().sort((a, b) => b.length - a.length)[0];
      if (!p) return shot('village');
      const i = Math.floor(p.count * 0.55);
      const j = Math.min(p.count - 1, i + 6);
      const x = p.line[i * 3];
      const z = p.line[i * 3 + 2];
      let dx = p.line[j * 3] - x;
      let dz = p.line[j * 3 + 2] - z;
      const l = Math.hypot(dx, dz) || 1;
      dx /= l;
      dz /= l;
      const cx = x - dz * (p.width * 0.36) - dx * 10;
      const cz = z + dx * (p.width * 0.36) - dz * 10;
      setView(cx, H(cx, cz) + 3.2, cz, x + dx * 130, H(x + dx * 130, z + dz * 130) + 9, z + dz * 130, 60);
    } else if (name === 'village') {
      // from the valley side, above the trees wherever the far bank is wooded
      const cx = v.x - up.x * 250 - al.x * 190;
      const cz = v.z - up.z * 250 - al.z * 190;
      setView(cx, Math.max(v.y + 42, H(cx, cz) + 34), cz, v.x + up.x * 30 + al.x * 10, v.y + 14, v.z + up.z * 30 + al.z * 10);
    } else if (name === 'summit') {
      // in the cleared line below the highest top station, looking up at it
      const top = resort.lifts.slice().sort((a, b) => b.top.y - a.top.y)[0];
      if (top) {
        const ux = (top.top.x - top.base.x) / (top.length || 1);
        const uz = (top.top.z - top.base.z) / (top.length || 1);
        const cx = top.top.x - ux * 120 - uz * 16;
        const cz = top.top.z - uz * 120 + ux * 16;
        setView(cx, H(cx, cz) + 30, cz, top.top.x, top.top.y + 9, top.top.z, 120);
      } else {
        const t = world.topStation;
        setView(t.x + up.x * 110 - al.x * 60, t.y + 34, t.z + up.z * 110 - al.z * 60, v.x, v.y + 200, v.z, 200);
      }
    } else if (name === 'lake') {
      const k = world.lake;
      // low over the water, looking across the lake to the mountain
      const far = Math.hypot(k.x - world.summit.x, k.z - world.summit.z) || 1;
      const cx = k.x + ((k.x - world.summit.x) / far) * Math.min(k.rx, k.rz) * 0.6;
      const cz = k.z + ((k.z - world.summit.z) / far) * Math.min(k.rx, k.rz) * 0.6;
      setView(cx, k.level + 2.6, cz, world.summit.x, world.summit.y - 650, world.summit.z, 120);
    } else {
      // the resort from across the valley: the village at the bottom, the lifts above it
      let x0 = v.x;
      let x1 = v.x;
      let z0 = v.z;
      let z1 = v.z;
      for (const l of resort.lifts) {
        for (const st of l.stations) {
          x0 = Math.min(x0, st.x);
          x1 = Math.max(x1, st.x);
          z0 = Math.min(z0, st.z);
          z1 = Math.max(z1, st.z);
        }
      }
      // (a bare mountain: the meadow in the valley and what will be the first lift's top; where the
      // village stands on the mountain, that is the place to look up to)
      const firstTop = world.hamlet ?? world.starter.liftTop;
      if (!resort.lifts.length) {
        z0 = Math.min(z0, firstTop.z);
        z1 = Math.max(z1, firstTop.z);
        x0 = Math.min(x0, firstTop.x);
        x1 = Math.max(x1, firstTop.x);
      }
      // Look from across the valley, a little to one side and above, then pull back and slide until the village
      // and every station sit inside the picture, clear of the bar along the top.
      const pts: THREE.Vector3[] = [new THREE.Vector3(v.x, v.y, v.z)];
      for (const l of resort.lifts) for (const st of l.stations) pts.push(new THREE.Vector3(st.x, st.y, st.z));
      if (!resort.lifts.length) pts.push(new THREE.Vector3(firstTop.x, H(firstTop.x, firstTop.z), firstTop.z));
      const dir = new THREE.Vector3(al.x * 0.28 - up.x * 0.86, 0.5, al.z * 0.28 - up.z * 0.86).normalize();
      const target = new THREE.Vector3((x0 + x1) / 2, 0, (z0 + z1) / 2);
      target.y = H(target.x, target.z) + 40;
      let d = Math.max(1700, Math.hypot(x1 - x0, z1 - z0) * 1.15);
      const right = new THREE.Vector3();
      const away = new THREE.Vector3(-dir.x, 0, -dir.z).normalize();
      const q = new THREE.Vector3();
      const tanHalf = Math.tan((camera.fov * Math.PI) / 360);
      for (let pass = 0; pass < 12; pass++) {
        camera.position.copy(target).addScaledVector(dir, d);
        camera.lookAt(target);
        camera.updateMatrixWorld();
        let u0 = 1;
        let u1 = -1;
        let w0 = 1;
        let w1 = -1;
        for (const p of pts) {
          q.copy(p).project(camera);
          u0 = Math.min(u0, q.x);
          u1 = Math.max(u1, q.x);
          w0 = Math.min(w0, q.y);
          w1 = Math.max(w1, q.y);
        }
        // the picture's usable part: between the tools on the left and a panel on the right, below the bar
        const grow = Math.max((u1 - u0) / 1.1, (w1 - w0) / 1.25, 0.2);
        const cu = (u0 + u1) / 2 - 0.06;
        const cw = (w0 + w1) / 2 + 0.12;
        right.setFromMatrixColumn(camera.matrixWorld, 0);
        // part of the way each time, and only ever pulling back: near things move more than far
        // ones when the view slides, so whole steps would swing to and fro
        target.addScaledVector(right, cu * d * tanHalf * camera.aspect * 0.6);
        target.addScaledVector(away, ((cw * d * tanHalf) / Math.max(0.3, dir.y)) * 0.6);
        target.y = H(target.x, target.z) + 40;
        if (grow > 1) d *= Math.min(1.5, grow);
      }
      setView(target.x + dir.x * d, target.y + dir.y * d, target.z + dir.z * d, target.x, target.y, target.z);
    }
  };
  shot(params.get('shot') ?? 'tycoon');

  const num = (v: number) => Math.round(v).toLocaleString('en');
  /** A building's own figures for its card. */
  const buildingRows = (b: Building): [string, string][] => {
        const t = BUILDING_TYPES[b.kind];
        if (servesGuests(t)) {
          const sold = eco.sales.get(b.id);
          const rows: [string, string][] = [
            ['At the tables now', `${people.eating.get(b.id) ?? 0} of ${seatsOf(b)}`],
            [t.drink ? 'Drinks today' : 'Meals today', num(sold?.n ?? 0)],
            ['Taken today', euro(sold?.income ?? 0)],
          ];
          const went = people.wentOn.get(b.id) ?? 0;
          if (went) rows.push(['Found it full today', `${num(went)} went on to another place`]);
          if (t.drink) return rows;
          // what the place makes of where it stands
          rows.push(['View', `${viewWord(b.view)}${b.sunset >= SUNSET_OPEN && b.view >= 0.3 ? ' · sunsets' : ''}`]);
          const looked = eco.sights.get(b.id);
          const looking = eco.sightsToday.get(b.id);
          if (looking) rows.push(['Came up on foot for the view', `${num(looking.n)} today`]);
          if (looked) rows.push(['Came up for the view yesterday', `${num(looked.n)} · ${euro(looked.income)}`]);
          const sitting = people.sitting.get(b.id) ?? 0;
          if (sitting) rows.push(['Sitting on for the sunset', num(sitting)]);
          const stayed = eco.sunsets.get(b.id);
          if (stayed) rows.push(['Stayed for the sunset', `${num(stayed.n)} · ${euro(stayed.income)}`]);
          const beds = b.supply !== 'road' ? DORM_BEDS[b.kind] : 0;
          const slept = eco.nights.get(b.id);
          if (beds) rows.push(['Slept here last night', slept ? `${slept.n} of ${beds} · ${euro(slept.income)}` : `0 of ${beds}`]);
          return rows;
        }
        if (t.role === 'fun' || (b.kind === 'reservoir' && (people.inSeason(b) || eco.visits.has(b.id)))) {
          // who is there now and who has been: each of them walked up to it
          const st = SIGHTS[b.kind];
          const today = eco.visitsToday.get(b.id);
          const came = eco.visits.get(b.id);
          const now = people.visiting.get(b.id) ?? 0;
          return [
            [b.kind === 'reservoir' ? 'At the pond now' : 'There now', st ? `${now} of ${st.room}` : num(now)],
            ['Visitors today', num(today?.n ?? 0)],
            ...(t.spend > 0 ? ([['Taken today', euro(today?.income ?? 0)]] as [string, string][]) : []),
            ['Yesterday', came ? (t.spend > 0 ? `${num(came.n)} · ${euro(came.income)}` : num(came.n)) : '–'],
            ...(b.kind === 'view' ? ([['View', viewWord(b.view)]] as [string, string][]) : []),
          ];
        }
        if (b.kind === 'blast') {
          const av = resort.avalanches;
          if (av.stale) av.refresh(resort);
          const bl = av.bulletin(session.weather);
          return [['Danger over the resort', !clock.winter ? 'none: summer' : bl.paths.length ? DANGER_WORDS[bl.level] : 'nothing in reach of a slide']];
        }
        if (b.kind === 'parking') {
          // a way in: who left a car here today and who arrived by it, and what joins it to the rest
          const gi = people.ways.findIndex((w) => w.building === b);
          if (gi < 0) return [];
          const line = people.busLine;
          const stops = !!line && line.stops.some((st) => st.way === gi);
          const share = resort.transport.fullFree ? PER_CAR_SHARED / PER_CAR : 1;
          return [
            ['Parked today', `${num(people.gateCars[gi] ?? 0)} of ${num(people.ways[gi].places * share)}`],
            ['Arrived here today', num(people.gateCame[gi] ?? 0)],
            ['Ski bus', stops ? `stops here · about every ${mmss(line!.wait * 2)}` : resort.transport.buses ? 'no stop here' : 'none running'],
          ];
        }
        if (t.role === 'service') return b.kind === 'patrol' ? [['People hurt today', num(people.today.hurt ?? 0)]] : [];
        const night = eco.nights.get(b.id);
        return [
          ['Guests last night', night ? `${night.n} of ${t.places}` : '–'],
          ['Taken last night', night ? euro(night.income) : '–'],
          ['View from the rooms', viewWord(b.view)],
        ];
  };
  /** How a lift or a building stands against what it cost: for the last rows of its card. */
  const dayName = (d: number): string => dayWords(d);
  const paidRows = (id: number, earns: boolean): [string, string][] => {
    const p = eco.payback(id);
    if (p.cost <= 0) return [];
    // something that takes no money itself (a rescue station, a garage) only has what it has cost
    if (!earns) return p.net < 0 ? [['Has cost to run', `${euro(-p.net)} since ${dayName(p.since)}`]] : [];
    if (p.paidDay) return [['Paid for itself', `on ${dayName(p.paidDay)}, after ${Math.max(1, p.paidDay - p.since + 1)} days`], ['Above its cost since', euro(p.net - p.cost)]];
    const left = p.cost - p.net;
    const pace = p.perDay > 0 ? `about ${num(Math.ceil(left / p.perDay))} more days at the last week's pace` : p.net < -1 ? 'not at this rate: it costs more to run than it takes' : 'not yet earning';
    return [
      ['Brought in so far', `${euro(p.net)} of the ${euro(p.cost)} it cost · ${Math.round(Math.max(0, (p.net / p.cost) * 100))}%`],
      ['Paid back in', pace],
    ];
  };
  const visitors = visitorsPanel(session, resort, (l) => builder.select('lift', l.id), {
    place(key) {
      // a run or a path, a place to eat, the view at the end of a path
      const [kind, id] = key.split(':');
      if (kind === 'run' || kind === 'view') builder.select('run', Number(id));
      else if (kind === 'eat') builder.select('building', Number(id));
    },
    map: () => builder.showMap('wishes'),
    lists: () => {
      showOpening('lifts');
      hud.open('open');
    },
  });
  const eco = session.economy;
  const toast = (text: string) => builder.ui.toast(text);
  /** a run shut for today's race: its switch is not the owner's until the race is over */
  const raceHeld = (r: { id: number; trail?: boolean }): string => (!r.trail && session.manage.race && session.manage.race.runId === r.id ? 'race' : '');
  const chips: HudChip[] = [
    {
      id: 'money',
      label: 'Money in the bank',
      icon: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM15.200 8.600A4 4 0 0 0 12.300 7.400c-2.300 0-3.900 2-3.900 4.600s1.600 4.600 3.900 4.600a4 4 0 0 0 2.900-1.200M7 10.800h5.500M7 13.200h5.500',
      value: () => euroShort(eco.cash),
      tone: () => (eco.sandbox ? '' : eco.watch > 0 ? 'bad' : cashTone(eco.cash, eco.overdraftLimit)),
      panel: financePanel(session, toast),
    },
    { id: 'visitors', label: 'Visitors on the mountain', icon: 'M9 11a3.2 3.2 0 1 0 0-6.4A3.2 3.2 0 0 0 9 11zM2.8 19.5c.4-3.4 3-5.4 6.2-5.4s5.800 2 6.200 5.400M16 11.200a2.800 2.800 0 1 0-.9-5.400M17.600 14.300c2.100.5 3.400 2.300 3.700 5.200', value: () => num(people.guests.length), panel: visitors },
    {
      id: 'mood',
      label: 'How visitors feel',
      icon: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8.500 14.500c.900 1.200 2.100 1.800 3.500 1.800s2.600-.600 3.500-1.800M9 9.800v.400M15 9.800v.400',
      value: () => (people.guests.length ? moodWord(people.moodNow()) : `${Math.round(people.rating)}`),
      tone: () => moodTone(people.guests.length ? people.moodNow() : people.rating),
      panel: visitors,
    },
    {
      id: 'weather',
      label: 'Weather and snow',
      icon: WEATHER_ICON.part,
      iconNow: () => WEATHER_ICON[skyNow(session.weather, clock.hour, session.midAltitude)],
      value: () => deg(session.weather.tempAt(world.village.y)),
      tone: () => (session.skiingStopped ? 'bad' : weatherTone(resort)),
      panel: weatherPanel(session, resort, {
        selectRun: (r) => builder.select('run', r.id),
        selectLift: (l) => builder.select('lift', l.id),
        lists: (v) => {
          showOpening(v);
          hud.open('open');
        },
      }),
    },
    {
      id: 'goals',
      label: 'Goals: what to aim for next',
      icon: GOAL_ICON,
      value: () => `${session.goals.count}/${GOALS.length}`,
      word: 'goals',
      panel: goalsPanel(session, seed),
    },
    {
      id: 'open',
      label: 'Open and shut: what is skied, walked and running today, and by whose word',
      icon: 'M7.500 7.500h9a4.500 4.500 0 0 1 0 9h-9a4.500 4.500 0 0 1 0-9zM16.500 14.200a2.200 2.200 0 1 0 0-4.400 2.200 2.200 0 0 0 0 4.400z',
      // (how many of the runs are skied today)
      value: () => `${resort.runs.filter(skiedToday).length}/${resort.runs.length}`,
      word: 'runs',
      tone: () => openingTone(session, resort, raceHeld),
      panel: openingPanel(session, resort, {
        selectRun: (r) => builder.select('run', r.id),
        selectLift: (l) => builder.select('lift', l.id),
        selectBuilding: (b) => builder.select('building', b.id),
        runHeld: raceHeld,
        map: (id) => builder.showMap(id ?? 'state'),
        window: (id) => {
          if (id === 'ops') showOps('cats');
          hud.open(id);
        },
      }),
    },
    {
      id: 'ops',
      label: 'Running the resort: snowcats, village services, huts',
      icon: 'M3 16.500h13.500l3-3.500h-4V8.500H9.500L7.500 13H3zM9.500 8.500L11 13M5.500 20h13a1.800 1.800 0 0 0 0-3.500h-13a1.800 1.800 0 0 0 0 3.500z',
      value: () => `${eco.groomers}`,
      word: 'snowcats',
      tone: () => {
        const plan = session.grooming.plan();
        return plan.wanted > plan.capacity + 0.5 ? 'warn' : '';
      },
      panel: operationsPanel(session, resort, {
        toast,
        lists: (v) => {
          showOpening(v);
          hud.open('open');
        },
        selectRun: (r) => builder.select('run', r.id),
        selectBuilding: (b) => builder.select('building', b.id),
        // stand before the house's door, above the roofs, from whichever side has no other house in the way
        showHouse: (h) => {
          const parts = houseParts(h);
          const [tx, tz] = houseLocal(h, parts.doorX, parts.doorZ);
          let best: [number, number] = [h.x, h.z];
          let bestScore = -Infinity;
          for (const turn of [0, 0.45, -0.45, 0.9, -0.9]) {
            const a = h.rot + turn;
            const cx = tx + Math.sin(a) * 30;
            const cz = tz + Math.cos(a) * 30;
            let clear = 14;
            for (const o of world.houses) if (o !== h) clear = Math.min(clear, Math.hypot(o.x - cx, o.z - cz) - o.r);
            for (const o of resort.buildings) clear = Math.min(clear, Math.hypot(o.x - cx, o.z - cz) - 9);
            // (an L's wing hides its door from that side)
            const hidden = h.plan === 'L' && Math.sign(turn) === h.side ? 6 : 0;
            const score = clear - Math.abs(turn) * 3 - hidden;
            if (score > bestScore) {
              bestScore = score;
              best = [cx, cz];
            }
          }
          setView(best[0], Math.max(h.y, world.heightAt(best[0], best[1])) + 19, best[1], tx, h.y + 3.5, tz);
        },
      }),
    },
  ];
  chips.push({
    id: 'race',
    label: 'Race day: who is on the course, and the board',
    icon: 'M6 21V4M6 4.500h11.500l-2.800 3.500 2.800 3.500H6',
    hidden: () => !session.manage.race,
    value: () => (session.manage.race ? raceWord(session.manage.race, clock.hour) : ''),
    tone: () => 'good',
    panel: racePanel(session, {
      // from below the finish, looking up the course
      show: (race) => {
        const run = resort.runs.find((r) => r.id === race.runId);
        if (!run) return;
        const c = race.course;
        const low = courseSpot(run, Math.min((run.count - 1) * 6 - 1, c.finish + 24), c.mid);
        const up = courseSpot(run, Math.max(c.top, c.finish - 45), c.mid);
        const cx = low.x + low.dx * 85;
        const cz = low.z + low.dz * 85;
        setView(cx, Math.max(world.heightAt(low.x, low.z) + 50, world.heightAt(cx, cz) + 30), cz, up.x, world.heightAt(up.x, up.z), up.z);
      },
    }),
  });
  /** when the council's window was last brought up to date: while it is open, closed land is washed over */
  let councilSeen = -1e9;
  chips.push({
    id: 'council',
    label: 'The village council: what the valley thinks, asks and votes on',
    icon: 'M4 20h16M5.500 20v-9.500M9.800 20v-9.500M14.200 20v-9.500M18.500 20v-9.500M3.500 10.500h17L12 4z',
    hidden: () => !session.council.on,
    value: () => (session.council.asks.length ? `${session.council.asks.length} to answer` : `${Math.round(session.council.mean)}`),
    tone: () => (session.council.asks.length ? 'warn' : session.council.mean < 35 ? 'bad' : ''),
    panel: councilPanel(session, {
      toast,
      seen: () => (councilSeen = performance.now()),
      // from the south, high enough to see the whole piece
      show: (x, z, r) => setView(x, world.heightAt(x, z) + r * 2.4, z + r * 2.6, x, world.heightAt(x, z), z),
    }),
  });
  // how steep the ground is as it lies, for the menu: what there is to lay runs on
  const lie = groundByGrade(world);
  const lieOfTheLand = `The ground as it lies: ${lie[0] + lie[1]} % green or blue, ${lie[2]} % red, ${lie[3] + lie[4]} % black or steeper.`;
  const hud = createHud({
    clock,
    chips,
    councilOn: () => session.council.on,
    onCouncil: (on) => {
      session.council.setOn(on);
      if (on) hud.open('council');
      else toast('The council is dismissed: no rent, no closed land, no votes. What it had decided is kept in case it is called again');
    },
    sky: state,
    skyByHand,
    quality: qualityName,
    info: `${scatter.treeCount.toLocaleString()} trees · ${(renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'WebGPU' : 'WebGL2'}`,
    mountain: realMap
      ? { name: mountain, seed, line: `${realMap.where} · ${realMap.km.toFixed(1)} km square`, about: realMap.about, facts: `${lieOfTheLand} ${realClimate(realMap)}`, credit: realCredit(realMap) }
      : { name: mountain, seed, line: `no. ${seed} · ${SHAPES[world.shape].name}`, about: SHAPES[world.shape].about, facts: lieOfTheLand, credit: null },
    hasLake: world.lake.rx > 0,
    shapes: SHAPE_ALL.map((id) => ({ id, name: SHAPES[id].name })),
    places: REAL_REGIONS.map((g) => ({
      name: g.name,
      maps: REAL_MAPS.filter((x) => x.region === g.id).map((x) => ({ id: x.id, name: x.name, tag: realLie(x), note: `${x.where} · a square of ${x.km.toFixed(1)} km · ${x.easy} % of the ground green or blue as it lies. ${realClimate(x)}`, here: x === realMap })),
    })).filter((g) => g.maps.length),
    onPlace: (id) => {
      // this resort is saved under its own number and waits there
      save();
      const p = new URLSearchParams(location.search);
      for (const k of ['time', 'season', 'shot', 'start', 'speed', 'seed']) p.delete(k);
      p.set('real', id);
      location.search = p.toString();
    },
    onChoose: () => {
      // this resort is saved under its own number and waits there
      save();
      const p = new URLSearchParams(location.search);
      for (const k of ['time', 'season', 'shot', 'start', 'speed', 'seed', 'real']) p.delete(k);
      p.set('choose', '1');
      // (the way back is in the address, so that it does not hang on what the browser keeps)
      p.set('from', realMap ? realMap.id : String(seed));
      location.search = p.toString();
    },
    onShape: (id) => {
      save();
      const next = seedFor(id as ShapeId, seed);
      const p = new URLSearchParams(location.search);
      for (const k of ['time', 'season', 'shot', 'start', 'speed', 'real']) p.delete(k);
      p.set('seed', String(next));
      location.search = p.toString();
    },
    sound: sound.on,
    onSound: (on) => sound.setOn(on),
    count: countPlay(),
    music: music.on,
    onMusic: (on) => music.setOn(on),
    onHelp: () => help(false),
    onSaves: () => saves(),
    onMountain: (n) => {
      // this resort is saved under its own number and waits there
      save();
      // (new mountains come from all ten forms; a number typed in is taken as it is)
      const next = n !== undefined && n !== null && n !== seed ? n : seedFor(null, seed);
      const p = new URLSearchParams(location.search);
      for (const k of ['time', 'season', 'shot', 'start', 'speed', 'real']) p.delete(k);
      p.set('seed', String(next));
      location.search = p.toString();
    },
    onShot: shot,
    onQuality: (q) => {
      save();
      const p = new URLSearchParams(location.search);
      p.set('q', q);
      location.search = p.toString();
    },
  });
  session.news = (text, tone) => hud.news(text, tone);
  // a save that came in from a file or a copy becomes the one kept here (how it went is said once the mountain is in view)
  if (loaded) save();
  // the music takes these if it is playing, in its own key; otherwise a plain chime
  session.onGoal = () => {
    if (!music.cue('goal')) sound.play('goal');
  };
  session.onSeason = () => {
    if (!music.cue('season')) sound.play('season');
  };
  let slideSoundAt = 0;
  session.onSlide = (e) => {
    slides.start(e.path, e.size, e.lies);
    if (e.hit || e.size >= 3) music.cue('slide');
    // (the team's shots at dawn come several at once: one roar is enough)
    if (performance.now() < slideSoundAt) return;
    slideSoundAt = performance.now() + 2500;
    sound.play(e.blasted ? 'blast' : 'slide');
  };
  if (params.get('hud') === '0') hud.root.classList.add('hidden');
  // the small sounds of the hands: a tick for any button, a thud when something goes up
  document.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest?.('button')) sound.play('tick');
  });
  const touchScreen = matchMedia('(pointer: coarse)').matches;
  const help = (first: boolean) => {
    const was = clock.speed;
    if (first) clock.speed = 0;
    showHelp({
      mountain,
      first,
      council: session.council.on,
      onCouncil: first ? (on) => session.council.setOn(on) : undefined,
      touch: touchScreen,
      onGoals: () => hud.open('goals'),
      onClose: () => {
        if (first) clock.speed = was || 1;
      },
    });
  };

  // Saved games: the resort as it stands, wrapped up for a named copy or a file.
  const packNow = (name: string): SaveFile =>
    packSave({
      name,
      seed,
      mountain,
      shape,
      summary: { when: clock.label, day: clock.day, bank: Math.round(eco.cash), lifts: resort.lifts.length, runs: resort.runs.length, buildings: resort.buildings.filter((b) => !b.owner).length },
      data: { ...resort.serialize(), game: session.serialize() },
    });
  const browserStore = (): Storage | null => {
    try {
      localStorage.setItem('alpenglow.probe', '1');
      localStorage.removeItem('alpenglow.probe');
      return localStorage;
    } catch {
      return null;
    }
  };
  const saves = () => {
    const was = clock.speed;
    clock.speed = 0;
    showSaves({
      pack: packNow,
      seed,
      mountain,
      suggest: `${mountain}, ${clock.date}, year ${clock.year}`,
      store: browserStore(),
      euro,
      onClose: () => {
        clock.speed = was;
      },
      load: (file) => {
        // the resort being played is written down first, under its own mountain; then the page starts again on the save's
        save();
        const text = JSON.stringify(file);
        let put = false;
        for (const st of [() => sessionStorage, () => localStorage]) {
          try {
            st().setItem(PENDING, text);
            put = true;
            break;
          } catch {
            /* try the other */
          }
        }
        if (!put) {
          toast('The browser gave no room to hand the save over. Nothing was changed');
          return;
        }
        saveAt = 0;
        removeEventListener('pagehide', save);
        saveOff = true;
        const p = new URLSearchParams(location.search);
        for (const k of ['time', 'season', 'shot', 'start', 'speed', 'real']) p.delete(k);
        p.set('seed', String(file.seed));
        const next = p.toString();
        if (`?${next}` === location.search) location.reload();
        else location.search = next;
      },
    });
  };

  const startOver = () => {
    saveAt = 0;
    removeEventListener('pagehide', save);
    saveOff = true;
    localStorage.removeItem(SAVE_KEY);
    location.reload();
  };
  // When the bank closes in for good the game stops and asks what next.
  let bankruptShown = false;
  const showBankrupt = () => {
    bankruptShown = true;
    clock.speed = 0;
    const el = document.createElement('div');
    el.className = 'modal';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.innerHTML = `<div><h2>The bank has taken the keys</h2><p>The resort stayed past its overdraft for eight days, a second time. After ${clock.day} days and ${num(eco.days.reduce((a, d) => a + d.visitors, 0))} visitors, the lifts stand still.</p><p>You can start again on this mountain with what you have learned, or keep this resort and carry on with money no longer a worry.</p><footer><button class="primary" data-a="again">Start over</button><button data-a="sandbox">Carry on without money worries</button></footer></div>`;
    el.addEventListener('click', (e) => {
      const a = (e.target as HTMLElement).dataset.a;
      if (a === 'again') startOver();
      else if (a === 'sandbox') {
        eco.sandbox = true;
        eco.bankrupt = false;
        eco.watch = 0;
        el.remove();
        clock.speed = 2;
        save();
      }
    });
    document.body.appendChild(el);
    (el.querySelector('button') as HTMLElement).focus();
  };

  const builder = createBuilder({
    world,
    resort,
    camera,
    dom: renderer.domElement,
    controls,
    overlays,
    onReset: () => startOver(),
    economy: eco,
    today: () => clock.day,
    onBuildingPreview: (plan, moving) => {
      lodges.preview(plan);
      rides.preview(plan);
      const was = planned.plan;
      planned.plan = plan && plan.kind === 'parking' ? plan : null;
      planned.moving = planned.plan ? (moving ?? -1) : -1;
      if (was || planned.plan) spursDirty = true;
    },
    snow: {
      note() {
        const w = session.weather;
        const v = world.village.y;
        // the highest ground there is to ski: the foot of the rock wall, more or less
        const top = Math.round(Math.min(world.summit.y - 250, v + 1050) / 100) * 100;
        const cm = (alt: number) => `${Math.round(w.depthAt(alt))} cm`;
        const line = w.snowLine;
        const lies = line <= 0 ? 'Snow lies down to the village' : line > 9000 ? 'No snow lies anywhere' : `Snow lies above about ${num(Math.round(line / 50) * 50)} m`;
        const zero = w.freezing;
        const frost = zero < v ? 'it is freezing down to the village' : zero > world.summit.y ? 'it is thawing right to the top' : `it freezes above ${num(Math.round(zero / 50) * 50)} m (the red line)`;
        const falling = w.precip > 0.02 ? (w.rainTo > v ? `. It is raining up to ${num(Math.round(w.rainTo / 50) * 50)} m and snowing above` : '. It is snowing') : '';
        return `How deep the snow lies. More falls the higher you go (about a third more at the top than in the village), and under the freezing level it comes as rain and the snow melts. Sunny faces and crests the wind strips hold less; shaded faces and lee hollows more. Now: ${cm(v)} in the village, ${cm(top)} at ${num(top)} m. ${lies}; ${frost}${falling}.`;
      },
      at(x, z) {
        const w = session.weather;
        const f = resort.snow;
        const depth = f.depthAt(w, x, z);
        const fresh = f.freshAt(w, x, z);
        const why = f.describe(x, z);
        // on a piste: what lies on the piste here, which is more than beside it where the cannons reach
        const run = resort.runAt(x, z);
        if (run && !run.trail) {
          const i = Resort.nearestOn(run, x, z).i;
          const on = resort.runDepth(run, i, (px, pz) => f.depthAt(w, px, pz));
          const made = (run.made >= 1 && resort.gunned(run, i) ? `, ${Math.round(run.made)} cm of it machine snow` : '') + (run.kept >= 1 && resort.keptOn(run, i) ? `, ${Math.round(run.kept)} cm of it from the depot` : '');
          return `${run.name}: ${on < 1 ? 'bare' : `${Math.round(on)} cm on the piste`}${made}${run.bare?.[i] === 2 ? ' · bare: walked, with the skis carried' : run.bare?.[i] ? ' · roped off' : on < SNOW_MIN ? ' · too thin: roped off in the morning if it stays so' : on < SNOW_GOOD ? ' · thin' : ''} · ${deg(w.tempAt(world.heightAt(x, z)))}`;
        }
        return `${depth < 1 ? 'bare' : `${Math.round(depth)} cm of snow`}${fresh >= 2 ? `, ${Math.round(fresh)} cm of it fresh` : ''} · ${deg(w.tempAt(world.heightAt(x, z)))}${why ? ` · ${why}` : ''}`;
      },
    },
    danger: {
      note() {
        const av = resort.avalanches;
        if (av.stale) av.refresh(resort);
        const w = session.weather;
        const how = 'New snow and the wind load the lee slopes; a few cold, still days settle them; a thaw or rain wakes them again.';
        if (!clock.winter) return `${how} In summer nothing slides: this is where the avalanches run in winter.`;
        const b = av.bulletin(w);
        const posts = resort.buildings.filter((x) => x.kind === 'blast' && x.open);
        const team = posts.length ? `Your blasting team shoots the paths over the resort from “${DANGER_WORDS[av.threshold]}” up at dawn, and every two hours after that, day and night${av.threshold < BLAST_AGAIN ? `, from “${DANGER_WORDS[BLAST_AGAIN]}” up` : ''}.` : b.paths.length ? 'There is no avalanche post: nothing brings them down before they come by themselves.' : '';
        if (!b.paths.length) return `${how} On the mountain today: ${DANGER_WORDS[b.general]}. No path reaches anything of yours.`;
        const worst = b.paths[0];
        return `${how} On the mountain today: ${DANGER_WORDS[b.general]}. Over the resort: ${b.paths.length === 1 ? 'one path' : `${b.paths.length} paths`}, the worst ${worst.name} above ${session.under(worst)} (${DANGER_WORDS[av.level(w, worst)]}). ${team}`;
      },
      at(x, z) {
        const av = resort.avalanches;
        const w = session.weather;
        const here = av.pathsAt(x, z).sort((a, b) => av.index(w, b) - av.index(w, a));
        if (!here.length) return 'no avalanche reaches here';
        const p = here[0];
        const size = av.size(w, p);
        const lvl = av.level(w, p);
        const now = lvl < 2 ? 'holds' : av.reaches(p, size, x, z) ? `a ${SIZE_WORDS[size]} slide would come this far` : `a ${SIZE_WORDS[size]} slide would stop above here`;
        const post = resort.buildings.some((b) => b.kind === 'blast' && b.open && Math.hypot(b.x - p.x, b.z - p.z) <= BLAST_REACH);
        return `${p.name}${here.length > 1 ? ` (+${here.length - 1})` : ''}: ${DANGER_WORDS[lvl]} · ${now}${p.minSize <= 4 ? (post ? ' · the team can shoot it' : ' · out of any team’s reach') : ''}`;
      },
    },
    wishes: {
      note: () => wishNote(people.wishes, (id) => resort.lifts.find((l) => l.id === id)?.name ?? ''),
      at: (x, z) => wishAt(people.wishes, resort, x, z),
    },
    depot: {
      heap: (b) => session.heapWords(b),
      ready: (b) => b.kind === 'depot' && !b.owner && b.heap !== false,
      spread: (b) => {
        session.spreadHeap(b, 'hand');
      },
    },
    insight: {
      aboard: (l) => people.lifts.get(l.id)?.riders ?? 0,
      houseNote(x, z) {
        // the click lands on the ground behind whatever was clicked: walk back toward the eye and take the first house the line of sight passes through
        const gy = world.heightAt(x, z);
        const dx = camera.position.x - x;
        const dy = camera.position.y - gy;
        const dz = camera.position.z - z;
        const len = Math.hypot(dx, dy, dz) || 1;
        for (let t = Math.min(60, len); t >= 0; t -= 1.5) {
          const px = x + (dx / len) * t;
          const py = gy + (dy / len) * t;
          const pz = z + (dz / len) * t;
          const h = world.houses.find((o) => Math.hypot(o.x - px, o.z - pz) < o.r * 0.85 && py - o.y < 6 + o.floors * 4.2);
          if (h) return session.village.tradeNote(h.id);
        }
        return null;
      },
      lift(l) {
        const lr = people.lifts.get(l.id);
        if (!lr) return paidRows(l.id, true);
        return [
          ['Waiting now', lr.queued ? `${lr.queued} · ${mmss(lr.waitNow)}` : 'nobody'],
          ['Riding now', `${lr.riders} of ${Math.round(lr.seatsUp)} seats`],
          ['Rides today', lr.downToday ? `${num(lr.ridesToday)} · ${num(lr.downToday)} of them down` : num(lr.ridesToday)],
          ['Mean wait today', lr.waitN ? mmss(lr.waitSum / lr.waitN) : '–'],
          ...paidRows(l.id, true),
        ];
      },
      run(r) {
        // in summer: by what it is for
        const ride = r.summerUse === 'bike';
        const mixed = r.summerUse === 'both';
        const path = r.use !== 'ski';
        if (r.use === 'none' && !(people.runNow.get(r.id) ?? 0) && !(people.runToday.get(r.id) ?? 0)) return [['View along it', viewWord(r.scenery)]];
        if (r.use === 'track') return [['Skiing it now', num(people.runNow.get(r.id) ?? 0)], ['Skiers today', num(people.nordicToday)], ['View along it', viewWord(r.scenery)]];
        return [
          [path ? (ride ? 'Riding it now' : mixed ? 'On it now' : 'Walking it now') : 'Skiing it now', num(people.runNow.get(r.id) ?? 0)],
          [path ? (ride ? 'Riders today' : mixed ? 'Walkers and riders today' : 'Walkers today') : 'Descents today', num(people.runToday.get(r.id) ?? 0)],
          ['View along it', viewWord(r.scenery)],
        ];
      },
      building(b) {
        if (b.owner) {
          // a villager's business: who is there, not what it takes
          const t = BUILDING_TYPES[b.kind];
          if (servesGuests(t)) return [['At the tables now', `${people.eating.get(b.id) ?? 0} of ${seatsOf(b)}`], [t.drink ? 'Drinks today' : 'Meals today', num(eco.sales.get(b.id)?.n ?? 0)]];
          if (t.role === 'beds') {
            const night = eco.nights.get(b.id);
            return [['Guests last night', night ? `${night.n} of ${t.places}` : '–']];
          }
          return [];
        }
        return [...buildingRows(b), ...paidRows(b.id, BUILDING_TYPES[b.kind].role !== 'service')];
      },
      // what the numbers mean and what would help, said where the owner is looking
      liftGoing(l) {
        if (!people.lifts.get(l.id)) return undefined;
        const g = liftGoing(people.wishes, l.id);
        return { title: `${g.title} · ${people.wishes.when}`, rows: g.rows.map((r) => ({ label: r.label, pct: r.pct, tint: AIM_HEX[r.kind] })), foot: g.foot };
      },
      runHeld(r) {
        const race = session.manage.race;
        return race && race.runId === r.id ? `Shut for today’s race, ${race.title}: the public is kept off it until tonight, and it opens again by itself tomorrow. The Race figure in the top bar shows the board.` : '';
      },
      runNotes(r) {
        const out: string[] = [];
        if (r.trail || (r.use !== 'ski' && r.summerUse !== 'walk')) {
          // a trail, or a piste given another use for the summer: judged by the summer's network
          if (r.summerUse === 'rest') return out;
          const sn = summerNet();
          const T = r.summerUse === 'bike' && sn.bike ? sn.bike : sn;
          const a = sn.runNode(r, false);
          const b = sn.runNode(r, true);
          if (r.count >= 2 && T.entry[a] > 3 && T.entry[b] > 3) out.push(r.trail ? 'Nobody can get onto this trail. Start it at the station of a chairlift or gondola that carries people on foot, on a run or another trail, by a hut, or in the village' : 'Nobody can get to it as a path: it needs a chairlift or gondola that carries people on foot, or a trail, to its top');
          else if (r.summerUse !== 'walk' && r.use === 'path' && people.bikeDemand.every((v) => v <= 0)) out.push('No riders come yet: people with bikes need a chairlift or gondola that carries them to the top of a bike trail, and a way back to where they left the car');
          return out;
        }
        const net = winterNet();
        if (r.count >= 2) {
          const top = net.runNode(r, false);
          const bottom = net.runNode(r, true);
          if (net.entry[top] > 3) out.push('Nobody can get to the top of this run. Start it at the top of a lift or on another run');
          else if (net.ease[bottom] > 3) out.push('There is no way on from the bottom. Bring it down to a lift, another run, the village or a car park');
          else {
            const need = Math.max(net.entry[top], net.ease[bottom]);
            if (need > r.cls) out.push(`The only way ${net.entry[top] >= net.ease[bottom] ? 'to it' : 'on from it'} is ${GRADE_NAME[need]}: skiers who cannot manage that stay away`);
            else if (r.cls === 3) out.push('Black: only experts come here, about one visitor in seven');
          }
        }
        if (r.use !== 'ski') return out;
        const n = people.runToday.get(r.id) ?? 0;
        if (r.groom && r.surface < 0.4 && n >= 300) out.push(`Worn to bumps by ${num(n)} descents since the snowcats left. A wider run, or another beside it, would spread them`);
        return out;
      },
      buildingNotes(b) {
        // something to see or do that nobody can walk up to: nobody is counted there, and why
        if (isSight(b) && b.open && b.idle && people.inSeason(b)) return ['Nobody can get to it, so nobody comes: only people who walk up to its door are counted. It needs a run or a path passing within about 90 m, a lift station within 180 m, or to stand within 480 m of where people arrive.'];
        if (b.kind !== 'parking' || !b.open) return [];
        const gi = people.ways.findIndex((w) => w.building === b);
        if (gi < 0 || people.gateLeads(gi)) return [];
        const line = people.busLine;
        return [
          line && line.stops.some((st) => st.way === gi)
            ? 'Nobody would park here yet: the ski bus stops, but nothing it leads to can be skied just now.'
            : gi === 0
              ? 'Nobody comes yet: a lift from beside it, and a run that comes back down to it, make a resort.'
              : `Nobody would park here: no lift within a walk of it${resort.transport.buses ? ', and the ski bus has no stop here' : ', and no ski bus'}. Its places stand empty. Put a lift within about 330 m, with a run back down, or turn the ski bus on (Running the resort, Getting here).`,
        ];
      },
      liftNotes(l) {
        const out: string[] = [];
        const net = winterNet();
        const base = net.stationNode(l, 0);
        const top = net.stationNode(l, l.stations.length - 1);
        if (net.entry[base] > 3) out.push('Nobody can get to the valley station. Bring a run down to it, or stand it by the village, a car park or the top of another lift');
        else if (net.ease[top] > 3) out.push('Nothing leads away from the top station, so nobody rides. Start a run there');
        else if (net.ease[top] === 3) out.push('The only way down from the top is black, so only experts ride: about one visitor in seven');
        else if (net.ease[top] === 2) out.push('The only way down from the top is red: beginners and easy-going skiers stay away');
        const lr = people.lifts.get(l.id);
        if (!lr || lr.waitN < 40) return out;
        const mean = lr.waitSum / lr.waitN;
        // five minutes in a queue is where visitors start to say so
        if (mean >= 240) out.push(`People have waited ${mmss(mean)} here on average today. A lift that carries more, or another way up, would shorten the queue`);
        return out;
      },
      alert() {
        if (!resort.hasArrival) return 'Nobody can reach the resort yet. The village stands on the mountain and the valley has only a road: build a car park beside the road (houses, Service) to say where the resort begins.';
        if (world.arrival === 'carpark' && !resort.lifts.length) return 'The car park is where visitors arrive. Now a lift from beside it up the mountain, and a run that comes back down to it.';
        return session.skiingStopped ? `Skiing has stopped: no way down has the ${SNOW_MIN} cm of snow it needs. ${session.snowHope()}` : '';
      },
      goal() {
        const g = session.goals.next(1)[0];
        return g ? `Next goal: ${g.title.charAt(0).toLowerCase()}${g.title.slice(1)}${g.reward ? `, for a grant of ${euroShort(g.reward)}` : ''}` : '';
      },
      resort() {
        const last = eco.days[eco.days.length - 1];
        return [
          ['Visitors now', num(people.guests.length)],
          ['Expected a day', num(people.expected)],
          ['In the bank', euroShort(eco.cash)],
          ['Yesterday', last ? euroShort(sumOf(last.inc) - sumOf(last.cost)) : '–'],
          ...(world.hamlet && eco.pilgrims.n ? ([['Rode up to see the village', `${num(eco.pilgrims.n)} · ${euroShort(eco.pilgrims.income)}`]] as [string, string][]) : []),
        ];
      },
    },
  });

  // W A S D or the arrow keys slide the camera over the map, whatever tool is in hand
  const held = new Set<string>();
  addEventListener('keydown', (e) => {
    if (!(e.target instanceof HTMLInputElement) && !e.metaKey && !e.ctrlKey) held.add(e.code);
  });
  addEventListener('keyup', (e) => held.delete(e.code));
  addEventListener('blur', () => held.clear());
  const slideDir = new THREE.Vector3();
  const slideSide = new THREE.Vector3();
  const slideCamera = (dt: number) => {
    const fx = (held.has('KeyD') || held.has('ArrowRight') ? 1 : 0) - (held.has('KeyA') || held.has('ArrowLeft') ? 1 : 0);
    const fz = (held.has('KeyW') || held.has('ArrowUp') ? 1 : 0) - (held.has('KeyS') || held.has('ArrowDown') ? 1 : 0);
    if (!fx && !fz) return;
    camera.getWorldDirection(slideDir);
    slideDir.y = 0;
    if (slideDir.lengthSq() < 1e-6) return;
    slideDir.normalize();
    slideSide.set(-slideDir.z, 0, slideDir.x);
    const speed = Math.max(40, camera.position.distanceTo(controls.target)) * 1.1 * dt;
    slideDir.multiplyScalar(fz * speed).addScaledVector(slideSide, fx * speed);
    camera.position.add(slideDir);
    controls.target.add(slideDir);
  };

  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  });

  const game = { renderer, scene, camera, controls, env, world, scatter, resort, builder, overlays, lifts, lodges, economy: eco, terrain, forest, mapAids, post, state, animals, session, clock, people, guests, traffic, road, tracks, hud, setView, shot, THREE, U, frames: 0, fps: 0, res: null as unknown, precip: null as unknown, sound, music, help, snowcats, snowguns, tune };
  (window as unknown as { game: typeof game }).game = game;

  // Adaptive resolution: when frames run late, draw fewer pixels (down to a floor) instead of
  // stuttering; when there is headroom, creep back up to the tier's ceiling. `?res=fixed` pins it.
  // A Mac in a scaled display mode has the page draw more points than its screen has (2940 across for a
  // panel of 2560), and shrinks the result. `?panel=1` draws the screen's own count instead; P flips between
  // the two, for judging them by eye. Off unless asked for: it softens the finest detail a little.
  // (A page is not told what its screen is made of: the panel is guessed from how many points across the
  // system has pages draw, for Apple's notebooks in their usual scaled modes; where two share a count, the
  // larger panel. A browser's zoom changes what it reports: one keeps the points across, another the width.)
  const PANELS: Record<number, number> = { 2940: 2560, 2880: 2560, 3420: 2880, 3360: 2880, 3584: 3072 };
  // (asked again at each use: a window can be moved to another screen)
  let acrossAsked = 0;
  let panelWide = 0;
  const lookAtScreen = (): void => {
    acrossAsked = [Math.round(screen.width * devicePixelRatio), screen.width * 2].find((w) => PANELS[w]) ?? 0;
    panelWide = /Mac/.test(navigator.platform) && devicePixelRatio >= 1.5 ? (PANELS[acrossAsked] ?? 0) : 0;
  };
  lookAtScreen();
  let panel = params.get('panel') === '1' && panelWide > 0;
  const ratioAsked = (): number => Math.min(panel && panelWide ? (devicePixelRatio * panelWide) / acrossAsked : devicePixelRatio, quality.pixelRatio);
  let maxRatio = ratioAsked();
  let minRatio = Math.min(maxRatio, Math.max(0.75, maxRatio * 0.5));
  const res = { ratio: maxRatio, adaptive: params.get('res') !== 'fixed', winT: 0, winN: 0, wait: 3, backoff: 4, sinceRaise: 99 };
  const setRatio = (r: number) => {
    res.ratio = r;
    renderer.setPixelRatio(r);
    res.winT = 0;
    res.winN = 0;
  };
  const adaptResolution = (frameSeconds: number) => {
    if (!res.adaptive || frameSeconds > 0.25) return; // ignore tab switches and hitches
    res.winT += frameSeconds;
    res.winN++;
    if (res.winT < 1) return;
    const avg = res.winT / res.winN;
    res.sinceRaise += res.winT;
    res.wait -= res.winT;
    res.winT = 0;
    res.winN = 0;
    if (res.wait > 0) return;
    if (avg > 1 / 51 && res.ratio > minRatio) {
      // too slow: pixel cost scales with the square of the ratio
      const step = Math.min(0.93, Math.max(0.8, Math.sqrt(1 / 60 / avg)));
      // if this follows a step up, that step was too much: wait longer before trying again
      if (res.sinceRaise < 4) res.backoff = Math.min(90, res.backoff * 2);
      setRatio(Math.max(minRatio, res.ratio * step));
      res.wait = res.backoff;
    } else if (avg < 1 / 57 && res.ratio < maxRatio) {
      setRatio(Math.min(maxRatio, res.ratio * 1.07));
      res.sinceRaise = 0;
      res.wait = 2;
    }
  };

  game.res = res;
  if (panel) setRatio(maxRatio);
  /** which of the two is on the screen now, and what P does */
  const panelSays = (): string =>
    panel ? `Test mode ON: ${panelWide} points across, the screen's own (faster). Press P for the usual ${acrossAsked}.` : `Test mode OFF: the usual ${acrossAsked} points across. Press P to try ${panelWide} (faster).`;
  /** on a screen that shows each point the game draws as one of its own, there is nothing to try */
  const noPanelSays = (): string => `Nothing to test on this screen: the game already draws exactly its ${Math.round(screen.width * devicePixelRatio)} points across. The test is for a MacBook's own screen.`;
  if (params.has('panel')) setTimeout(() => hud.news(panelWide ? panelSays() : noPanelSays()), 2500);
  if (params.has('panel'))
    addEventListener('keydown', (e) => {
      if ((e.key !== 'p' && e.key !== 'P') || e.metaKey || e.ctrlKey || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      lookAtScreen();
      if (!panelWide) {
        if (panel) {
          panel = false;
          maxRatio = ratioAsked();
          minRatio = Math.min(maxRatio, Math.max(0.75, maxRatio * 0.5));
          setRatio(maxRatio);
        }
        return hud.news(noPanelSays());
      }
      panel = !panel;
      maxRatio = ratioAsked();
      minRatio = Math.min(maxRatio, Math.max(0.75, maxRatio * 0.5));
      setRatio(maxRatio);
      hud.news(panelSays());
    });
  let last = performance.now();
  let acc = 0;
  let accN = 0;
  let seasonSmooth = clock.green;
  let lastHour = clock.hour;
  // falling snow and rain
  const precip = createPrecipitation(quality.grass >= 200 ? 26000 : 12000);
  scene.add(precip.mesh);
  game.precip = precip;
  const wx = session.weather;
  /** below every valley floor: "snow lies everywhere" (a real place can lie lower than any generated valley, down to the sea) */
  const SNOW_EVERYWHERE = realMap ? -1000 : 500;
  const lineNow = (): number => {
    if (skyByHand) return clock.winter ? SNOW_EVERYWHERE : 2400;
    const line = wx.snowLine;
    return line <= 0 ? SNOW_EVERYWHERE : Math.min(line, 4200);
  };
  let snowLine = lineNow();
  let fogDensity = 5.5e-5;
  /** the snow or rain that is drawn: it follows the weather's over a few seconds */
  let fallShown = skyByHand ? 0 : wx.precip;
  let fogFalloff = 1 / 1100;
  if (!skyByHand) {
    state.cloud = wx.cloud;
    state.wind = Math.min(1, wx.wind / 110);
    state.snow = Math.max(0, Math.min(1, wx.freshAt(world.village.y + 250) / 14));
  }
  let trafficAt = 0;
  let snowMapAt = 0;
  let viewMapAt = 0;
  let dangerAt = 0;
  let musicHour = clock.hour;
  const WIND_DIR = new THREE.Vector2(resort.wind.dirX, resort.wind.dirZ);
  renderer.setAnimationLoop(() => {
    const now = performance.now();
    adaptResolution((now - last) / 1000);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    acc += dt;
    accN++;
    if (acc > 0.5) {
      game.fps = accN / acc;
      const scale = Math.round((res.ratio / maxRatio) * 100);
      hud.setFps(game.fps, `${Math.round((forest.stats.nearTris + forest.stats.farTris) / 1000)}k tree triangles · ${guests.stats.near} people drawn in full, ${guests.stats.far} as specks · resolution ${scale}%`, scale < 100 ? ` · ${scale}%` : '');
      acc = 0;
      accN = 0;
    }

    // the game moves on: clock, lifts, visitors
    const tick = session.step(dt);
    if (tick.newDay) saveAt = performance.now() + 200;
    if (eco.bankrupt && !eco.sandbox && !bankruptShown) showBankrupt();
    hud.update();
    // seasons blend over a couple of seconds so the snow line visibly retreats
    // (how green the valley is by the date: it comes up through May and goes through the autumn)
    const season = clock.green;
    seasonSmooth += (season - seasonSmooth) * Math.min(1, dt * 1.6);
    if (Math.abs(seasonSmooth - season) < 0.002) seasonSmooth = season;
    env.hour = clock.hour;
    env.season = seasonSmooth;
    // the sky glides after the weather, so a front comes in over seconds even at high game speed
    if (!skyByHand) {
      // (slowly: at the fastest pace an hour is two seconds, and the sky must not flick)
      state.cloud += (wx.cloud - state.cloud) * Math.min(1, dt * 0.3);
      state.wind += (Math.min(1, wx.wind / 110) - state.wind) * Math.min(1, dt * 0.5);
      fallShown += (wx.precip - fallShown) * Math.min(1, dt * 0.5);
    }
    U.cloudCover.value = state.cloud;
    const oc = Math.max(0, Math.min(1, (state.cloud - 0.62) / 0.33));
    env.overcast = oc * oc * (3 - 2 * oc);

    // Wind: sets how fast and how far things sway, and how fast the cloud deck drifts.
    const windSpeed = state.wind * 24; // m/s
    U.wind.value.set(WIND_DIR.x * windSpeed, WIND_DIR.y * windSpeed);
    U.windStrength.value = state.wind;
    // by hand, the same wind reaches the lifts: gusts on open mid-mountain ground, km/h
    if (skyByHand) resort.setWind(state.wind * 110);

    // where snow lies, and how far one can see: falling snow closes the view in, valley fog
    // fills the bottom and leaves the tops in the sun
    snowLine += (lineNow() - snowLine) * Math.min(1, dt * 1.2);
    U.snowLine.value = snowLine;
    const murk = skyByHand ? 0 : fallShown;
    const low = skyByHand ? 0 : wx.fog;
    const density = (5.5e-5 + murk * 3.4e-4) * (1 - low) + 6.0e-3 * low;
    const falloff = ((1 / 1100) * (1 - murk) + (1 / 5000) * murk) * (1 - low) + (1 / 110) * low;
    fogDensity += (density - fogDensity) * Math.min(1, dt * 0.4);
    fogFalloff += (falloff - fogFalloff) * Math.min(1, dt * 0.4);
    U.fogDensity.value = fogDensity;
    U.mist.value += (low - U.mist.value) * Math.min(1, dt * 0.4);
    U.fogFalloff.value = fogFalloff;
    U.windPhase.value += dt * (0.35 + state.wind * 2.6);
    const drift = dt * (0.0012 + state.wind * 0.02);
    U.cloudDrift.value.x += WIND_DIR.x * drift;
    U.cloudDrift.value.y += WIND_DIR.y * drift;

    // Snow only stays on the trees while it is fresh: as game time passes, wind shakes it off
    // and daytime sun melts it. Dragging the slider up is a new snowfall.
    let hours = clock.hour - lastHour;
    if (hours < -12) hours += 24;
    lastHour = clock.hour;
    if (hours > 0 && hours < 6) {
      // a snowfall loads the trees where most of the forest stands
      const falling = skyByHand ? 0 : wx.snowfall(world.village.y + 250);
      if (falling > 0) state.snow = Math.min(1, state.snow + falling * 0.3 * hours);
      else if (state.snow > 0) {
        const sunny = Math.max(0, Math.sin(env.sunElevation)) * (1 - state.cloud * 0.6);
        const perHour = 0.025 + state.wind * state.wind * 0.9 + sunny * 0.22;
        state.snow = Math.max(0, state.snow - perHour * hours);
      }
    }
    U.snowLoad.value = state.snow;

    slideCamera(dt);
    controls.update();
    // keep the camera above ground
    const ground = world.heightAt(camera.position.x, camera.position.z) + 2.5;
    if (camera.position.y < ground) camera.position.y = ground;
    const dist = camera.position.distanceTo(controls.target);
    camera.near = Math.min(20, Math.max(0.5, dist * 0.02));
    camera.updateProjectionMatrix();

    env.update(camera, controls.target, dist);
    renderer.toneMappingExposure = env.exposure;
    U.overlayGain.value = 0.85 / env.exposure;
    // the floodlights come on a little before the evening session and go out after it
    const floodOn = people.evening || (clock.late && clock.hour >= 17.5);
    U.flood.value += ((floodOn ? 1 : 0) - U.flood.value) * Math.min(1, dt * 1.5);
    // (put out for good once nothing of them can be seen: by day the ground is drawn without working its lights out)
    if (!floodOn && U.flood.value < 0.0005) U.flood.value = 0;
    builder.update(dt);
    overlays.showParcels(builder.tool !== 'inspect' || performance.now() - councilSeen < 1200);
    applyResortChanges();
    lifts.update(dt, camera);
    airWarmth.value = session.weather.tempAt(world.village.y);
    guests.update(dt, camera, clock.speed > 0);
    {
      const race = session.manage.race;
      raceView.update(race, race ? (resort.runs.find((r) => r.id === race.runId) ?? null) : null, clock.hour, dt, camera.position);
    }
    slides.update(dt, clock.day + clock.hour / 24);
    snowguns.update(dt, resort.runs, U.wind.value.x, U.wind.value.y);
    {
      // whoever is out of doors down there may frighten the chamois (those on a chair pass over them)
      afoot.length = 0;
      if (game.frames % 90 === 0) animals.setBuilt([...resort.buildings.map((b) => ({ x: b.x, z: b.z, r: BUILDING_TYPES[b.kind].radius })), ...resort.lifts.flatMap((l) => [l.base, l.top].map((e) => ({ x: e.x, z: e.z, r: 16 })))]);
      for (const g of people.guests) if (g.pose !== POSE.inside && g.pose !== POSE.sit) afoot.push(g);
      const snows = session.weather.tempAt(world.treeline) < 1 ? fallShown : 0;
      animals.update(tick.dt, seasonSmooth > 0.5, clock.hour, afoot, snows * tick.dt * 0.0011, camera.position);
      if (game.frames % 20 === 0) {
        for (const r of resort.runs) {
          const was = lay.get(r.id) ?? r.surface;
          // (-1: not skied, and its tracks gone)
          const is = r.use === 'ski' ? r.surface : -1;
          if (is < 0 ? was >= 0 : was >= 0 && is > was + 0.004) tracks.wipe(r.id, is < 0 ? 1 : (is - was) / Math.max(0.004, 1 - was));
          lay.set(r.id, is);
        }
      }
      tracks.update(snows * tick.dt * 0.0011, tick.dt / SECONDS_PER_HOUR, seasonSmooth <= 0.5);
    }
    // wings go up between mid-morning and late afternoon, under a sky with room in it, in little wind and nothing falling
    // (a wing takes off, a sled sets out, for each visitor who has really gone in: nothing goes round empty)
    const visited = (id: number): number => people.visitedToday.get(id) ?? 0;
    gliders.update(clock.speed > 0 ? dt * (1 + 0.5 * clock.speed) : 0, clock.hour > 9.6 && clock.hour < 17.6 && state.cloud < 0.72 && state.wind < 0.4 && fallShown < 0.08, visited);
    rides.update(clock.speed > 0 ? dt * (1 + 0.5 * clock.speed) : 0, visited);
    tradeSigns.sync(session.village.trades, seasonSmooth <= 0.5);
    snowcats.update(dt, clock.hour, clock.winter, clock.speed > 0);
    // cars on the valley road and in the car parks: as many stand there as there are day visitors about
    if (traffic) {
      gateAt -= dt;
      if (gateAt <= 0) {
        gateAt = 1;
        // who is here today and came by car, by the way in they left it at
        gateIn.clear();
        for (const g of people.guests) if (g.came === 'car') gateIn.set(g.gateId, (gateIn.get(g.gateId) ?? 0) + 1);
        carsBelow = 0;
        const lots: Lot[] = [];
        for (const w of resort.waysIn()) {
          // (a drawn place stands for many: a third full is shown as half, full only as full)
          const full = Math.min(1, (gateIn.get(w.id) ?? 0) / Math.max(1, w.places)) ** 0.6;
          const line = w.building ? road?.lines[parkOrder.indexOf(w.building.id)] : null;
          if (w.building && line) lots.push({ x: w.building.x, y: w.building.y, z: w.building.z, rot: w.building.rot, line, full });
          else if (!w.building) carsBelow = full;
        }
        traffic.setLots(lots);
        traffic.setStops(people.busLine ? people.busLine.stops.map((b) => b.s) : []);
      }
      walkersBy.length = 0;
      for (const g of people.guests) {
        if (g.pose === POSE.inside || g.pose === POSE.sit || !traffic.nearRoad(g.x, g.z)) continue;
        const v = Math.min(9, g.speed) * 1.4;
        walkersBy.push(g.x, g.z, g.x + g.hx * v, g.z + g.hz * v);
      }
      if (villagers) for (const v of villagers.folk) if (v.indoors <= 0 && traffic.nearRoad(v.x, v.z)) walkersBy.push(v.x, v.z, v.x + Math.sin(v.heading) * 1.8, v.z + Math.cos(v.heading) * 1.8);
      const cold = wx.tempAt(world.village.y) < 0.8;
      const falls = skyByHand ? 0 : fallShown;
      traffic.update(tick.dt, clock.hour, carsBelow, people.busLine ? people.buses : undefined, walkersBy, cold ? falls : 0, camera);
      // the road: white while it snows, ploughed within the hour after; wet from rain and in a thaw
      const h = tick.dt / 480;
      roadState.fresh.value = Math.max(0, Math.min(1, roadState.fresh.value + (cold ? falls * 1.6 : 0) * h - (falls > 0.02 && cold ? 0.35 : 1.1) * h));
      const wetter = !cold && falls > 0.02 ? 1 : wx.tempAt(world.village.y) > 1.5 && seasonSmooth < 0.4 ? 0.5 : 0;
      roadState.wet.value += (wetter - roadState.wet.value) * Math.min(1, h * (wetter > roadState.wet.value ? 6 : 1.2));
    }
    // and the people who live there, about the lanes
    villagers?.update(tick.dt, clock.hour, fallShown, camera, taken);
    yard?.update(dt, taken);
    // stoves burn in the cold half of the year, and hardest morning and evening
    smoke?.update(clock.speed > 0 ? dt : 0, (1 - 0.8 * seasonSmooth) * (clock.hour > 5 && clock.hour < 23.5 ? 1 : 0.5), camera);
    // what falls past the camera is what falls on the ground being looked at: snow where it is
    // cold enough at that height, rain below
    const rainHere = Math.max(0, Math.min(1, (wx.tempAt(world.heightAt(controls.target.x, controls.target.z)) - 0.3) / 1));
    precip.update(dt, camera, skyByHand ? 0 : fallShown, rainHere, U.wind.value.x, U.wind.value.y);
    sound.update(dt, {
      wind: state.wind,
      rain: skyByHand ? 0 : wx.precip * rainHere,
      snow: skyByHand ? 0 : wx.precip * (1 - rainHere),
      far: Math.min(1, Math.max(0, (dist - 150) / 2500)),
      summer: seasonSmooth > 0.5,
      night: clock.night,
    });
    music.update(dt, {
      hour: clock.hour,
      day: clock.day,
      summer: seasonSmooth > 0.5,
      night: clock.night,
      wind: state.wind,
      rain: skyByHand ? 0 : wx.precip * rainHere,
      snow: skyByHand ? 0 : wx.precip * (1 - rainHere),
      cloud: wx.cloud,
    });
    // a horn when the lifts open and when the last one stops, unless the day is being run fast
    if (clock.speed > 0 && clock.speed <= 2) {
      if (musicHour < OPEN_HOUR && clock.hour >= OPEN_HOUR) music.cue('open');
      if (musicHour < CLOSE_HOUR && clock.hour >= CLOSE_HOUR) music.cue('close');
    }
    musicHour = clock.hour;
    // the traffic map is redrawn from the tracks every second or so while it is up
    // so is the snow map, from the snowpack as it stands
    if (builder.mapMode === 'snow' && now > snowMapAt) {
      snowMapAt = now + 1500;
      terrain.setSnow((out) => resort.snow.fill(wx, out));
      U.freezeAlt.value = wx.freezing;
    }
    // and the views map, which changes only as trees come down
    if (builder.mapMode === 'view' && now > viewMapAt) {
      viewMapAt = now + 3000;
      terrain.setSnow((out, n) => resort.scenery.fill(out, n));
    }
    // (the three share one picture: whichever is put up next is drawn afresh at once)
    if (builder.mapMode !== 'view') viewMapAt = 0;
    if (builder.mapMode !== 'snow') snowMapAt = 0;
    if (builder.mapMode !== 'danger') dangerAt = 0;
    if (builder.mapMode === 'danger' && now > dangerAt) {
      dangerAt = now + 1500;
      terrain.setSnow((out) => resort.avalanches.fill(wx, out));
    }
    // what is open and shut is drawn again every second or so while that map is up
    stateView.show(builder.mapMode === 'state');
    if (builder.mapMode !== 'state') stateAt = 0;
    else {
      const scale = Math.max(0.16, Math.min(1.5, camera.position.distanceTo(controls.target) / 1700));
      if (now > stateAt || Math.abs(scale - stateScale) > stateScale * 0.1) {
        stateAt = now + 1200;
        stateScale = scale;
        const s = stateLines(resort, eco, raceHeld);
        stateView.set(s.lines, s.spots, scale);
      }
    }
    // the lines of where people are heading are drawn again every couple of seconds while that map is up
    wishView.show(builder.mapMode === 'wishes');
    if (builder.mapMode !== 'wishes') wishAtTime = 0;
    else {
      // (the bands keep their width on the screen: drawn again as the eye moves in or out)
      const scale = Math.max(0.16, Math.min(1.5, camera.position.distanceTo(controls.target) / 1700));
      if (now > wishAtTime || Math.abs(scale - wishScale) > wishScale * 0.1) {
        wishAtTime = now + 2500;
        wishScale = scale;
        const w = wishLines(people.wishes.day, resort);
        wishView.set(w.lines, w.spots, scale);
      }
    }
    if (builder.mapMode === 'traffic' && now > trafficAt) {
      trafficAt = now + 1200;
      terrain.setTraffic(people.traffic, people.trafficN, people.trafficPeak);
    }
    const grassOn = seasonSmooth > 0.45 && camera.position.y - ground < 420;
    grassNear.group.visible = grassOn;
    grassFar.group.visible = grassOn;
    if (grassOn) {
      grassNear.update(camera);
      grassFar.update(camera);
    }
    horizon.update(renderer, env.lightDir);
    // a map view shows the bare ground: the trees fade out and are then not drawn at all
    forest.group.visible = U.mapFade.value < 0.985;
    mapAids.update();
    forest.update(camera);
    rocks.update(camera, renderer.domElement.height);
    terrain.update(camera);
    post.render();
    game.frames++;
    if (game.frames === 3) {
      loading.classList.add('done');
      if (loadNote) setTimeout(() => hud.news(loadNote.text, loadNote.tone), 900);
      // a new owner is told the few things there are to know, once
      if (!restored && saving && stored(OLD_KEY)) setTimeout(() => hud.news('The mountains have been reshaped: this is a new ' + mountainName(seed) + '. The resort you built on the old one could not be brought across.', 'warn'), 1500);
      if (!restored && saving && params.get('hud') !== '0' && !stored('alpenglow.seen')) {
        try {
          localStorage.setItem('alpenglow.seen', '1');
        } catch {
          /* then it shows again next time */
        }
        setTimeout(() => help(true), 700);
      } else if (!restored && saving && params.get('hud') !== '0') {
        // a new mountain: the council is offered, and left alone unless it is wanted
        setTimeout(() => hud.news('A new mountain. The village council does not sit unless you call it: ··· menu, Village council'), 2500);
      }
    }
  });
}

if (choosing) {
  /** a mountain as the list names it: a real place by its name, any other by its number */
  const keyOf = (v: string | null): string | null => {
    const real = realById(v);
    if (real) return real.id;
    const n = asSeed(v);
    return n === null ? null : realBySeed(n)?.id ?? String(n);
  };
  const goTo = (key: string): string => (/^\d+$/.test(key) ? `seed=${key}` : `real=${key}`);
  // the mountain that was being played: the one the menu sent the player here from, or else the one on record
  const played = keyOf(params.get('from')) ?? keyOf(stored(LAST_KEY));
  // the mountains that have a resort kept in this browser
  const kept: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = keyOf(/^alpenglow\.resort\.v[12]\.(\d+)$/.exec(localStorage.key(i) ?? '')?.[1] ?? null);
      if (k !== null && !kept.includes(k)) kept.push(k);
    }
  } catch {
    /* nothing is kept here */
  }
  const open = (go: string | null): void => {
    const p = new URLSearchParams(location.search);
    for (const k of ['choose', 'from', 'seed', 'real']) p.delete(k);
    if (go) p.set(go.split('=')[0], go.split('=')[1]);
    location.search = p.toString();
  };
  void showChooser({
    base: import.meta.env.BASE_URL,
    current: played,
    kept,
    onPick: (key) => open(goTo(key)),
    // (with no mountain on record but a resort kept, the plain address opens what the game always opened on)
    onBack: played !== null ? () => open(goTo(played)) : everPlayed() ? () => open(null) : null,
  });
} else boot().catch((e) => {
  console.error('[snowglow] boot failed', e);
  loading.innerHTML = `<pre style="max-width:80vw;white-space:pre-wrap;font:13px ui-monospace,monospace">Could not start: ${String(e?.stack ?? e)}</pre>`;
});
