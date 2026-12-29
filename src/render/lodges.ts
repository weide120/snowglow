import * as THREE from 'three/webgpu';
import { tune } from './tune';
import { mulberry32 } from '../core/rng';
import { ExtraId } from '../sim/extras';
import { BUILDING_TYPES, Building, BuildingKind, BuildingPlan } from '../sim/resort';
import { BEAM, FRAME, GLASS, ROOF, SNOW, STONE, TIMBER, addChalet, roofOpts, solarPanels, windowAt } from './buildings';
import { addExtras } from './extrasParts';
import { addBridgeHead, addChapel, addDepot, addIgloo, addKinder, addMeeting, addReservoir, addStaff, addSupply, addTickets } from './worksModels';
import { MeshBuilder, RGB, SURF, rgb, scaleRgb } from './meshBuilder';
import { BENCH, S, STEEL, flag, terrace } from './lodgeParts';
import { addApres, addChalets, addGarage, addGrand, addPatrol, addRink, addSpa, addView, addWorkshop, addBlast, addParking } from './lodgeModels';
import { addCoaster, addFerrata, addLaunch, addLido, addRopes, addZip } from './summerModels';

/**
 * The huts and lodges the player builds. Each kind is one low-poly model, front towards +z:
 * the building stands at the back of its pad and the sun terrace fills the front, where the
 * people simulation seats its guests (see `terraceSeats` in the resort model).
 */

/** A snack bar: a small cabin with a serving hatch under a canopy. */
function addKiosk(b: MeshBuilder, rnd: () => number, o: Shown): void {
  const timber = TIMBER[Math.floor(rnd() * TIMBER.length)];
  const roof = ROOF[Math.floor(rnd() * ROOF.length)];
  const w = 5.2;
  const z0 = -4.4;
  const z1 = -0.9;
  b.surf = SURF.stone;
  b.box([-w / 2 - 0.1, -1.5, z0 - 0.1], [w / 2 + 0.1, 0.4, z1 + 0.1], STONE, STONE, 0.6);
  b.surf = SURF.boards;
  b.box([-w / 2, 0.4, z0], [w / 2, 2.7, z1], timber, scaleRgb(timber, 0.8));
  // the hatch: a lit opening, a counter, a flap propped open as a canopy
  b.surf = SURF.glass;
  b.quad([-1.7, 1.15, z1 + 0.03], [1.7, 1.15, z1 + 0.03], [1.7, 2.25, z1 + 0.03], [-1.7, 2.25, z1 + 0.03], rgb('#3a2a1c'), [0, 0, 1], 0, 0.85);
  b.surf = SURF.plain;
  b.box([-1.95, 1.02, z1], [1.95, 1.15, z1 + 0.5], BEAM, scaleRgb(BENCH, 1.05), 0.3);
  b.surf = SURF.planks;
  b.push(new THREE.Matrix4().makeTranslation(0, 2.3, z1 + 0.02).multiply(new THREE.Matrix4().makeRotationX(-1.15)));
  b.box([-1.85, 0, -0.04], [1.85, 1.2, 0.04], scaleRgb(timber, 1.1), scaleRgb(timber, 1.1), 0.7);
  b.pop();
  b.surf = SURF.plain;
  for (const s of [-1, 1]) b.beam([s * 1.75, 1.15, z1 + 0.45], [s * 1.75, 2.72, z1 + 1.06], 0.035, BEAM);
  // a door at the side and a menu board
  b.surf = SURF.planks;
  b.quad([w / 2 + 0.03, 0.4, -3.6], [w / 2 + 0.03, 0.4, -2.6], [w / 2 + 0.03, 2.3, -2.6], [w / 2 + 0.03, 2.3, -3.6], scaleRgb(timber, 0.7), [1, 0, 0]);
  b.surf = SURF.paint;
  b.quad([-2.45, 1.2, z1 + 0.04], [-1.95, 1.2, z1 + 0.04], [-1.95, 2.2, z1 + 0.04], [-2.45, 2.2, z1 + 0.04], rgb('#24303a'), [0, 0, 1]);
  // a low shed roof falling to the back, with its winter snow
  const pitch = 0.2;
  b.push(new THREE.Matrix4().makeTranslation(0, 3.25, z1 + 1.0).multiply(new THREE.Matrix4().makeRotationX(pitch)));
  b.surf = SURF.roof;
  b.box([-w / 2 - 0.6, -0.2, -5.4], [w / 2 + 0.6, 0, 0], scaleRgb(roof, 0.8), roof);
  b.surf = SURF.plain;
  b.box([-w / 2 - 0.66, -0.3, -0.08], [w / 2 + 0.66, 0.05, 0.06], BEAM);
  b.forceSnow = 2;
  b.box([-w / 2 - 0.5, 0, -5.3], [w / 2 + 0.5, 0.42, -0.12], scaleRgb(SNOW, 0.86), SNOW);
  b.forceSnow = null;
  if (roofOpts.solar) solarPanels(b, -w / 2 - 0.35, w / 2 + 0.35, -5.2, -0.25, 0.52, true);
  b.pop();
  b.surf = SURF.boards;
  for (const s of [-1, 1]) b.tri([s * (w / 2), 2.7, z0], [s * (w / 2), 2.7, z1], [s * (w / 2), 3.2, z1], timber, timber, timber, [s, 0, 0]);
  b.quad([-w / 2, 2.7, z1], [w / 2, 2.7, z1], [w / 2, 3.2, z1], [-w / 2, 3.2, z1], timber, [0, 0, 1]);
  // a lamp over the hatch
  b.surf = SURF.plain;
  b.box([-0.14, 2.42, z1 + 0.04], [0.14, 2.62, z1 + 0.22], rgb('#f3e2b4'), rgb('#3a3a3a'), 0, 1);
  terrace(b, BUILDING_TYPES.kiosk.radius, { deck: false, rail: null, parasols: 2, more: o.extras.includes('terrace') });
}

/** The big one at the top of a lift: glass to the valley under a roof that lifts toward the view. */
function addRestaurant(b: MeshBuilder, rnd: () => number, o: Shown): void {
  const timber = TIMBER[1 + Math.floor(rnd() * 2)];
  const w = 19;
  const z0 = -10.6;
  const z1 = -0.7;
  const hBack = 3.6;
  const hFront = 6.2;
  b.surf = SURF.stone;
  b.box([-w / 2 - 0.2, -3, z0 - 0.2], [w / 2 + 0.2, 0.9, z1 + 0.2], STONE, STONE, 0.6);
  // back and side walls in timber, the front all glass between posts
  b.surf = SURF.boards;
  b.box([-w / 2, 0.9, z0], [w / 2, hBack, z0 + 0.3], timber);
  for (const s of [-1, 1]) {
    const x = s * (w / 2);
    b.quad([x, 0.9, z0], [x, 0.9, z1], [x, hFront, z1], [x, hBack, z0], timber, [s, 0, 0]);
    b.quad([x - s * 0.3, 0.9, z0], [x - s * 0.3, 0.9, z1], [x - s * 0.3, hFront, z1], [x - s * 0.3, hBack, z0], scaleRgb(timber, 0.6), [-s, 0, 0]);
    for (let c = 0; c < 3; c++) windowAt(b, x, 1.9, z0 + 2 + c * 3, s, 0, 1.6, 1.5, rnd() < 0.7 ? 0.8 : 0, null);
  }
  b.surf = SURF.glass;
  b.quad([-w / 2, 0.9, z1 - 0.1], [w / 2, 0.9, z1 - 0.1], [w / 2, hFront, z1 - 0.1], [-w / 2, hFront, z1 - 0.1], scaleRgb(GLASS, 1.25), [0, 0, 1], 0, 0.75);
  b.surf = SURF.plain;
  const bays = 8;
  for (let k = 0; k <= bays; k++) {
    const x = -w / 2 + (w * k) / bays;
    b.box([x - 0.13, 0.9, z1 - 0.16], [x + 0.13, hFront, z1 + 0.06], BEAM);
  }
  b.box([-w / 2, 3.3, z1 - 0.14], [w / 2, 3.5, z1 + 0.05], BEAM);
  b.box([-w / 2, 0.9, z1 - 0.14], [w / 2, 1.25, z1 + 0.08], scaleRgb(timber, 0.8));
  // the roof: one plane rising to the front, well out over the terrace
  const run = z1 - z0;
  const pitch = Math.atan((hFront - hBack) / run);
  b.push(new THREE.Matrix4().makeTranslation(0, hBack + 0.1, z0).multiply(new THREE.Matrix4().makeRotationX(-pitch)));
  const L = run / Math.cos(pitch);
  b.surf = SURF.roof;
  b.box([-w / 2 - 0.9, 0, -0.9], [w / 2 + 0.9, 0.3, L + 2.2], scaleRgb(ROOF[2], 0.8), ROOF[2]);
  b.surf = SURF.plain;
  b.box([-w / 2 - 0.96, -0.12, L + 2.1], [w / 2 + 0.96, 0.36, L + 2.3], BEAM);
  for (const s of [-1, 1]) b.box([s * (w / 2 + 0.9) - 0.07, -0.1, -0.9], [s * (w / 2 + 0.9) + 0.07, 0.36, L + 2.2], BEAM);
  b.forceSnow = 2;
  b.box([-w / 2 - 0.75, 0.3, -0.8], [w / 2 + 0.75, 0.78, L + 2.0], scaleRgb(SNOW, 0.86), SNOW);
  b.forceSnow = null;
  // (panels leave the kitchen's flue its place)
  if (roofOpts.solar) solarPanels(b, -w / 2 - 0.5, w / 2 + 0.5, -0.5, L + 1.8, 0.88, true, (x, z) => Math.abs(x - w * 0.3) < 0.95 && Math.abs(z - 2.3) < 1.35);
  b.pop();
  // posts carry the overhang
  for (const s of [-1, 1]) b.box([s * (w / 2 - 0.3) - 0.12, 0.07, z1 + 1.7], [s * (w / 2 - 0.3) + 0.12, hFront + 0.4, z1 + 1.94], BEAM);
  // a kitchen flue and a delivery door at the back
  b.surf = SURF.steel;
  b.cylinder(w * 0.3, z0 + 2.2, hBack, hBack + 2.4, 0.28, 0.28, 6, STEEL, true, 0.6);
  b.surf = SURF.paint;
  b.quad([3, 0.9, z0 - 0.03], [0.6, 0.9, z0 - 0.03], [0.6, 3.1, z0 - 0.03], [3, 3.1, z0 - 0.03], rgb('#56606a'), [0, 0, -1]);
  flag(b, -w / 2 - 1.6, z1 + 1.2, rgb('#c8402f'));
  terrace(b, BUILDING_TYPES.restaurant.radius, { deck: true, rail: 'glass', parasols: 4, more: o.extras.includes('terrace') });
}

function addHut(b: MeshBuilder, rnd: () => number, o: Shown): void {
  b.push(new THREE.Matrix4().makeTranslation(0, 0, -4.5));
  addChalet(b, rnd, { w: 10.5, d: 6.6, timberFloors: 1, balcony: false });
  b.pop();
  flag(b, 6.6, 0.4, rgb('#c8402f'));
  // skis left leaning on a rack by the door
  b.surf = SURF.plain;
  b.box([-5.6, 0.07, 0.1], [-3.4, 0.16, 0.26], BEAM);
  b.box([-5.6, 1.1, 0.1], [-3.4, 1.2, 0.2], BEAM);
  for (const x of [-5.55, -3.45]) b.box([x - 0.06, 0.07, 0.1], [x + 0.06, 1.2, 0.22], BEAM);
  b.surf = SURF.paint;
  const skis = [rgb('#e2483d'), rgb('#2d7fd3'), rgb('#f2b632'), rgb('#3aa66a'), rgb('#f4f1ea'), rgb('#9a56c9')];
  for (let k = 0; k < 6; k++) b.beam([-5.3 + k * 0.33, 0.1, 0.42], [-5.3 + k * 0.33, 1.95, 0.2], 0.045, skis[k]);
  terrace(b, BUILDING_TYPES.hut.radius, { deck: true, rail: 'timber', parasols: 2, more: o.extras.includes('terrace') });
}

function addGuesthouse(b: MeshBuilder, rnd: () => number): void {
  addChalet(b, rnd, { w: 11, d: 12.5, timberFloors: 2, balcony: true });
  // a sign over the door and a bench in the sun
  b.surf = SURF.paint;
  b.box([-1.5, 3.05, 6.3], [1.5, 3.6, 6.4], rgb('#2f5f8a'), rgb('#2f5f8a'));
  b.box([-1.3, 3.2, 6.4], [1.3, 3.45, 6.43], rgb('#f0ead8'));
  b.surf = SURF.boards;
  b.box([2.6, 0.45, 6.5], [4.6, 0.52, 6.9], BENCH, BENCH, 0.4);
  b.surf = SURF.plain;
}

function addHotel(b: MeshBuilder, rnd: () => number): void {
  addChalet(b, rnd, { w: 15, d: 19, timberFloors: 3, balcony: true });
  // an entrance canopy on posts, with the name board above it
  const z = 9.6;
  b.surf = SURF.plain;
  for (const s of [-1, 1]) b.box([s * 2.6 - 0.14, 0, z + 2.6], [s * 2.6 + 0.14, 3.2, z + 2.9], BEAM);
  b.surf = SURF.roof;
  b.box([-3.1, 3.2, z], [3.1, 3.42, z + 3.2], scaleRgb(ROOF[0], 0.8), ROOF[0]);
  b.forceSnow = 2;
  b.box([-3.0, 3.42, z + 0.1], [3.0, 3.8, z + 3.1], scaleRgb(SNOW, 0.86), SNOW);
  b.forceSnow = null;
  b.surf = SURF.paint;
  b.box([-2.6, 3.45, z + 3.2], [2.6, 4.1, z + 3.3], rgb('#7a2f2a'));
  b.box([-2.3, 3.62, z + 3.3], [2.3, 3.92, z + 3.33], rgb('#e9c979'), rgb('#e9c979'), 0, 0.6);
  // a low glazed wing along one side: the spa
  b.surf = SURF.stone;
  b.box([7.6, -2.5, -7], [11.2, 0.75, 3], STONE, STONE, 0.6);
  b.surf = SURF.glass;
  b.box([7.6, 0.75, -6.9], [11.1, 3.1, 2.9], scaleRgb(GLASS, 1.3), scaleRgb(GLASS, 1.3), 0, 0.5);
  b.surf = SURF.plain;
  for (let k = 0; k <= 4; k++) b.box([11.04, 0.75, -6.9 + k * 2.45 - 0.08], [11.2, 3.1, -6.9 + k * 2.45 + 0.08], FRAME);
  b.surf = SURF.roof;
  b.box([7.5, 3.1, -7.2], [11.5, 3.34, 3.2], scaleRgb(ROOF[2], 0.8), ROOF[2]);
  b.forceSnow = 2;
  b.box([7.6, 3.34, -7.1], [11.4, 3.78, 3.1], scaleRgb(SNOW, 0.86), SNOW);
  b.forceSnow = null;
  flag(b, -9.4, 9.2, rgb('#2f6f9a'));
  b.surf = SURF.plain;
}

/** A villager's sports shop: a small house with a lit shop window, a name board and skis for hire out by the door. */
function addShop(b: MeshBuilder, rnd: () => number): void {
  addChalet(b, rnd, { w: 9.5, d: 10, timberFloors: 1, balcony: false });
  const z = 5.0;
  // the shop window, lit, beside the door; its board above
  b.surf = SURF.plain;
  b.box([0.9, 0.75, z + 0.06], [4.3, 2.75, z + 0.2], FRAME);
  b.surf = SURF.glass;
  b.quad([1.05, 0.9, z + 0.22], [4.15, 0.9, z + 0.22], [4.15, 2.6, z + 0.22], [1.05, 2.6, z + 0.22], scaleRgb(GLASS, 1.3), [0, 0, 1], 0, 0.9);
  b.surf = SURF.paint;
  b.box([-3.9, 3.0, z + 0.2], [4.3, 3.65, z + 0.32], rgb('#b8452f'));
  b.box([-3.5, 3.17, z + 0.32], [3.9, 3.48, z + 0.35], rgb('#f3ead2'), rgb('#f3ead2'), 0, 0.5);
  // skis and boards in the window
  const cols = [rgb('#e2483d'), rgb('#2d7fd3'), rgb('#f2b632'), rgb('#3aa66a'), rgb('#9a56c9')];
  for (let k = 0; k < 5; k++) b.beam([1.5 + k * 0.55, 1.0, z + 0.24], [1.6 + k * 0.55, 2.45, z + 0.24], 0.05, cols[k]);
  // a rack of hire skis out in the snow
  b.surf = SURF.plain;
  b.box([-4.9, 0.07, z + 1.3], [-2.3, 0.16, z + 1.46], BEAM);
  b.box([-4.9, 1.1, z + 1.3], [-2.3, 1.2, z + 1.4], BEAM);
  for (const x of [-4.85, -2.35]) b.box([x - 0.06, 0.07, z + 1.3], [x + 0.06, 1.2, z + 1.42], BEAM);
  b.surf = SURF.paint;
  for (let k = 0; k < 7; k++) b.beam([-4.6 + k * 0.34, 0.1, z + 1.62], [-4.6 + k * 0.34, 1.95, z + 1.4], 0.045, cols[k % 5]);
  flag(b, 5.9, z + 0.8, rgb('#b8452f'));
  b.surf = SURF.plain;
}

/** A house going up: footings, the timber frame, rafters without a roof, planks stacked beside it. */
function addSite(b: MeshBuilder): void {
  const w = 9;
  const d = 10;
  b.surf = SURF.stone;
  b.box([-w / 2 - 0.2, -2, -d / 2 - 0.2], [w / 2 + 0.2, 0.5, d / 2 + 0.2], STONE, STONE, 0.6);
  const fresh = rgb('#d9b98a');
  b.surf = SURF.boards;
  // posts and the ring beam, the first floor's joists, the rafters
  for (const x of [-w / 2 + 0.2, 0, w / 2 - 0.2]) for (const z of [-d / 2 + 0.2, 0, d / 2 - 0.2]) b.box([x - 0.13, 0.5, z - 0.13], [x + 0.13, 5.6, z + 0.13], fresh);
  for (const y of [3.0, 5.6]) {
    for (const z of [-d / 2 + 0.2, d / 2 - 0.2]) b.box([-w / 2, y, z - 0.12], [w / 2, y + 0.24, z + 0.12], fresh);
    for (const x of [-w / 2 + 0.2, w / 2 - 0.2]) b.box([x - 0.12, y, -d / 2], [x + 0.12, y + 0.24, d / 2], fresh);
  }
  for (let k = 0; k <= 5; k++) b.box([-w / 2, 3.0, -d / 2 + 0.2 + k * 1.92 - 0.07], [w / 2, 3.2, -d / 2 + 0.2 + k * 1.92 + 0.07], fresh);
  for (let k = 0; k <= 5; k++) {
    const z = -d / 2 + 0.2 + k * 1.92;
    b.beam([-w / 2 - 0.4, 5.7, z], [0, 8.3, z], 0.09, fresh);
    b.beam([w / 2 + 0.4, 5.7, z], [0, 8.3, z], 0.09, fresh);
  }
  b.box([-0.1, 8.2, -d / 2], [0.1, 8.42, d / 2], fresh);
  // one wall already boarded up
  b.box([-w / 2 + 0.2, 0.5, -d / 2 + 0.1], [w / 2 - 0.2, 3.0, -d / 2 + 0.22], scaleRgb(fresh, 0.92));
  // planks, a pallet of blocks under a tarpaulin, a hoarding along the lane
  for (let k = 0; k < 4; k++) b.box([w / 2 + 1.2, 0.05 + k * 0.22, -2.4], [w / 2 + 2.3, 0.25 + k * 0.22, 2.6], scaleRgb(fresh, 1 - k * 0.04), scaleRgb(fresh, 1 - k * 0.04), 0.5);
  b.surf = SURF.paint;
  b.box([-w / 2 - 2.6, 0.05, 1.2], [-w / 2 - 1.1, 1.15, 3.0], rgb('#2f6f9a'), rgb('#3d86b8'), 0.4);
  for (let k = 0; k < 4; k++) {
    const x = -w / 2 + 0.6 + k * 2.6;
    b.box([x, 0.1, d / 2 + 2.2], [x + 2.2, 1.5, d / 2 + 2.27], rgb(k % 2 ? '#e7e2d6' : '#d2572f'));
  }
  b.surf = SURF.plain;
}

/** What has been added to a building, as far as it shows. */
interface Shown {
  extras: ExtraId[];
  melted: boolean;
}
const BUILD: Record<BuildingKind, (b: MeshBuilder, rnd: () => number, o: Shown) => void> = {
  shop: addShop, kiosk: addKiosk, hut: addHut, restaurant: addRestaurant, guesthouse: addGuesthouse, hotel: addHotel, chalets: addChalets, grand: addGrand,
  apres: addApres, rink: addRink, spa: addSpa, view: addView, patrol: addPatrol, garage: addGarage, workshop: addWorkshop, blast: addBlast, parking: addParking,
  lido: addLido, ropes: addRopes, coaster: addCoaster, zip: addZip, ferrata: addFerrata, launch: addLaunch,
  tickets: addTickets, kinder: addKinder, meeting: addMeeting, reservoir: addReservoir, depot: addDepot, staff: addStaff, supply: addSupply,
  bridge: addBridgeHead, chapel: addChapel, igloo: (b, rnd, o) => addIgloo(b, rnd, o.melted),
};

export interface Lodges {
  group: THREE.Group;
  sync(list: Building[]): void;
  /** the building in hand while placing one: shown where it would stand, or hidden */
  preview(plan: BuildingPlan | null): void;
}

export function createLodges(material: THREE.Material): Lodges {
  const group = new THREE.Group();
  const geometries = new Map<string, THREE.BufferGeometry>();
  const none: ExtraId[] = [];
  const geometry = (kind: BuildingKind | 'site', variant: number, extras: ExtraId[] = none, melted = false): THREE.BufferGeometry => {
    const key = `${kind}:${variant}:${extras.length ? [...extras].sort().join('+') : ''}:${melted ? 1 : 0}`;
    let g = geometries.get(key);
    if (!g) {
      const b = new MeshBuilder();
      if (kind === 'site') addSite(b);
      else {
        // (the house's own model draws a bigger terrace and the panels on its roof; the rest stands beside it)
        roofOpts.solar = extras.includes('solar');
        try {
          BUILD[kind](b, mulberry32(variant * 977 + kind.length * 31 + 5), { extras, melted });
        } finally {
          roofOpts.solar = false;
        }
        addExtras(b, kind, extras, variant);
      }
      g = b.build();
      geometries.set(key, g);
    }
    return g;
  };
  const place = (mesh: THREE.Mesh, p: { x: number; y: number; z: number; rot: number }) => {
    mesh.position.set(p.x, p.y, p.z);
    mesh.rotation.set(0, p.rot, 0);
    mesh.scale.setScalar(S);
    mesh.updateMatrixWorld();
  };
  const views = new Map<number, THREE.Mesh>();
  const ghost = new THREE.Mesh(geometry('hut', 0), material);
  ghost.visible = false;
  ghost.castShadow = true;
  ghost.frustumCulled = false;
  group.add(ghost);
  let ghostKind: BuildingKind = 'hut';

  return {
    group,
    sync(list) {
      const seen = new Set<number>();
      for (const b of list) {
        seen.add(b.id);
        let mesh = views.get(b.id);
        // a house the villagers are still building is drawn as its frame
        const want = (b.site ?? 0) > 0 ? geometry('site', 0) : geometry(b.kind, b.id % 4, b.extras, !!b.melted);
        if (mesh && mesh.geometry !== want) mesh.geometry = want;
        if (!mesh) {
          mesh = new THREE.Mesh(want, material);
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          // (each model has its own ball round it: out of the picture it is not drawn, out of the sun's picture not into that)
          mesh.frustumCulled = tune.unseen;
          views.set(b.id, mesh);
          group.add(mesh);
        }
        place(mesh, b);
      }
      for (const [id, mesh] of views) {
        if (seen.has(id)) continue;
        group.remove(mesh);
        views.delete(id);
      }
    },
    preview(plan) {
      if (!plan || plan.issues.length) {
        ghost.visible = false;
        return;
      }
      if (plan.kind !== ghostKind) {
        ghostKind = plan.kind;
        ghost.geometry = geometry(plan.kind, 0);
      }
      place(ghost, plan);
      ghost.visible = true;
    },
  };
}
