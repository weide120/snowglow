import * as THREE from 'three/webgpu';
import { Fn, abs, attribute, float, instanceColor, mix, positionLocal, step, vec4 } from 'three/tsl';
import { World } from '../gen/terrain';
import { GuestState, POSE, People } from '../sim/people';
import { SKI as ON_SKIS } from '../sim/network';
import { applyWorldLighting } from './lighting';
import { MeshBuilder, RGB, rgb } from './meshBuilder';
import { N, U, floodLight } from './shared';

const SKI = rgb('#1f2328');
const PANTS = rgb('#2a3142');
const SKIN = rgb('#e6b08c');
const WHITE = rgb('#ffffff');
const GOGGLE = rgb('#16181c');
const POLE = rgb('#aeb6bd');
const BOOT = rgb('#23262c');
const PACK = rgb('#4a4f3c');

export const JACKETS = ['#e2483d', '#2d7fd3', '#f2b632', '#3aa66a', '#9a56c9', '#f08a3c', '#23b7c4', '#e85f9c', '#f4f1ea', '#30343b', '#b7e04a'];
const JACKET_RGB = JACKETS.map((hex) => {
  const c = new THREE.Color(hex);
  return [Math.max(c.r, 0.02), Math.max(c.g, 0.02), Math.max(c.b, 0.02)] as RGB;
});
/** The jacket a guest wears, as linear colour. */
export const jacketOf = (look: number): RGB => JACKET_RGB[look % JACKET_RGB.length];
/**
 * The colour an instance of a person is given: the jacket, and whether they have skis with them.
 * A person on foot is marked by a red below nought, which the material reads to fold the skis
 * and poles away; the colour itself is taken without its sign.
 */
export function wearOf(g: { look: number; kind: number }, out: THREE.InstancedBufferAttribute, i: number): void {
  const c = jacketOf(g.look);
  out.setXYZ(i, g.kind === ON_SKIS ? c[0] : -c[0], c[1], c[2]);
}

/** People are drawn larger than life so they read from a tycoon camera. */
export const PERSON_SCALE = 1.6;

export type PersonPose = 'seated' | 'seatedFar' | 'ski' | 'pole1' | 'pole2' | 'walk1' | 'walk2' | 'stand' | 'down' | 'bench' | 'hike1' | 'hike2' | 'bike' | 'far' | 'town0' | 'town1' | 'town2';

type V3 = [number, number, number];

/** A box running from p to q, `hx` wide and `hd` deep, for limbs and bodies that lie in the fore-and-aft plane. */
function slab(b: MeshBuilder, p: V3, q: V3, hx: number, hd: number, col: RGB): void {
  const d = new THREE.Vector3(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
  const len = d.length();
  if (len < 1e-5) return;
  d.normalize();
  const side = new THREE.Vector3(1, 0, 0);
  const v = new THREE.Vector3().crossVectors(d, side);
  if (v.lengthSq() < 1e-6) v.set(0, 0, 1);
  v.normalize();
  const u = new THREE.Vector3().crossVectors(v, d).normalize();
  b.push(new THREE.Matrix4().makeBasis(u, v, d).setPosition(p[0], p[1], p[2]));
  b.box([-hx, -hd, 0], [hx, hd, len], col);
  b.pop();
}

interface Stance {
  skis: 'on' | 'carried' | 'none';
  /** forward tilt of each shin and backward tilt of each thigh, radians */
  shin: number;
  thigh: number;
  /** how far each foot is ahead of the body (walking) */
  feet: [number, number];
  /** forward lean of the body */
  torso: number;
  /** each arm: swing forward from hanging straight down, and how far it is held out */
  arms: [[number, number], [number, number]];
  /** how far the pole tips trail behind the hands, radians from straight down; null for no poles in hand */
  poles: number | null;
  /** someone who lives here: a hat and no goggles, nothing on the back */
  town?: boolean;
}

/** A standing figure put together from a stance. Faces +z, origin on the snow between the feet. */
function figure(b: MeshBuilder, st: Stance): void {
  const jacket = () => (b.forceGlow = 1);
  const plain = () => (b.forceGlow = 0);
  plain();
  let hipY = 0;
  let hipZ = 0;
  const walking = st.skis !== 'on';
  [-1, 1].forEach((s, leg) => {
    const x = s * (walking ? 0.13 : 0.17);
    const fz = st.feet[leg];
    if (walking) {
      // a straight leg from hip to foot
      slab(b, [x, 0.14, fz], [x, 0.98, 0], 0.1, 0.1, PANTS);
      b.box([x - 0.09, 0, fz - 0.16], [x + 0.09, 0.28, fz + 0.18], BOOT);
      hipY += 0.98 / 2;
      return;
    }
    gear(b, () => b.box([x - 0.06, 0, fz - 0.85], [x + 0.06, 0.04, fz + 0.95], SKI));
    b.box([x - 0.09, 0.04, fz - 0.16], [x + 0.09, 0.32, fz + 0.14], BOOT);
    const knee: V3 = [x, 0.3 + 0.5 * Math.cos(st.shin), fz + 0.5 * Math.sin(st.shin)];
    const hip: V3 = [x, knee[1] + 0.46 * Math.cos(st.thigh), knee[2] - 0.46 * Math.sin(st.thigh)];
    slab(b, [x, 0.3, fz], knee, 0.1, 0.1, PANTS);
    slab(b, knee, hip, 0.11, 0.11, PANTS);
    hipY += hip[1] / 2;
    hipZ += hip[2] / 2;
  });
  const up: V3 = [0, Math.cos(st.torso), Math.sin(st.torso)];
  const hip: V3 = [0, hipY - 0.06, hipZ];
  const neck: V3 = [0, hip[1] + up[1] * 0.66, hip[2] + up[2] * 0.66];
  jacket();
  slab(b, hip, neck, 0.26, 0.16, WHITE);
  const hands: V3[] = [];
  [-1, 1].forEach((s, arm) => {
    const [swing, out] = st.arms[arm];
    const sh: V3 = [s * 0.33, neck[1] - up[1] * 0.1, neck[2] - up[2] * 0.1];
    const hand: V3 = [sh[0] + s * Math.sin(out) * 0.56, sh[1] - Math.cos(swing) * Math.cos(out) * 0.56, sh[2] + Math.sin(swing) * Math.cos(out) * 0.56];
    slab(b, sh, hand, 0.08, 0.08, WHITE);
    hands.push(hand);
  });
  // helmet over the face
  const hu = st.torso * 0.5;
  const head: V3 = [0, neck[1] + Math.cos(hu) * 0.04, neck[2] + Math.sin(hu) * 0.04];
  b.push(new THREE.Matrix4().makeTranslation(head[0], head[1], head[2]).multiply(new THREE.Matrix4().makeRotationX(hu)));
  b.box([-0.15, 0.2, -0.16], [0.15, 0.38, 0.16], WHITE);
  plain();
  b.box([-0.13, 0, -0.13], [0.13, 0.22, 0.14], SKIN);
  if (!st.town) b.box([-0.14, 0.12, 0.11], [0.14, 0.22, 0.17], GOGGLE);
  b.pop();
  if (st.poles !== null) {
    for (const h of hands) b.beam(h, [h[0], h[1] - Math.cos(st.poles) * 1.2, h[2] - Math.sin(st.poles) * 1.2], 0.02, POLE);
  }
  if (st.skis === 'none' && !st.town) {
    // a rucksack
    plain();
    slab(b, [0, hip[1] + up[1] * 0.14, hip[2] + up[2] * 0.14 - 0.2], [0, neck[1] - up[1] * 0.06, neck[2] - up[2] * 0.06 - 0.2], 0.2, 0.1, PACK);
  }
  if (st.skis === 'carried') {
    // skis over the right shoulder, poles in the other hand
    const sx = 0.36;
    const h = hands[0];
    gear(b, () => {
      b.beam([sx, neck[1] - 0.5, neck[2] + 0.5], [sx, neck[1] + 0.86, neck[2] - 0.62], 0.05, SKI);
      b.beam([sx - 0.07, neck[1] - 0.48, neck[2] + 0.46], [sx - 0.07, neck[1] + 0.88, neck[2] - 0.66], 0.05, SKI);
      b.beam([h[0], h[1], h[2] + 0.55], [h[0], h[1] + 0.12, h[2] - 0.6], 0.02, POLE);
    });
  }
}

/** Skis and what goes with them: marked so the figure can shed them in summer. */
function gear(b: MeshBuilder, draw: () => void): void {
  b.forceSnow = 1;
  draw();
  b.forceSnow = 0;
}

/** Low-poly person in one of the poses the game draws. Faces +z; origin on the snow (for `seated`: the bench top). */
export function buildPerson(pose: PersonPose): THREE.BufferGeometry {
  const b = new MeshBuilder();
  b.forceSnow = 0;
  const M = () => new THREE.Matrix4();
  const jacket = () => (b.forceGlow = 1);
  const plain = () => (b.forceGlow = 0);
  plain();
  if (pose === 'seated') {
    // thighs forward, shins down, skis dangling
    for (const s of [-1, 1]) {
      b.box([s * 0.16 - 0.1, 0.0, -0.1], [s * 0.16 + 0.1, 0.2, 0.5], PANTS);
      b.box([s * 0.16 - 0.09, -0.5, 0.36], [s * 0.16 + 0.09, 0.05, 0.54], PANTS);
      b.push(M().makeTranslation(s * 0.16, -0.56, 0.5).multiply(M().makeRotationX(0.25)));
      gear(b, () => b.box([-0.07, -0.03, -0.75], [0.07, 0.02, 0.95], SKI));
      b.pop();
    }
    jacket();
    b.box([-0.26, 0.15, -0.2], [0.26, 0.8, 0.12], WHITE);
    for (const s of [-1, 1]) b.box([s * 0.34 - 0.08, 0.28, -0.1], [s * 0.34 + 0.08, 0.74, 0.3], WHITE);
    b.box([-0.15, 0.98, -0.17], [0.15, 1.16, 0.15], WHITE);
    plain();
    b.box([-0.13, 0.8, -0.13], [0.13, 1.0, 0.13], SKIN);
    b.box([-0.14, 0.92, 0.1], [0.14, 1.02, 0.16], GOGGLE);
  } else if (pose === 'seatedFar') {
    // on a chair across the valley: legs, skis, a jacket and a head
    b.box([-0.26, -0.5, -0.1], [0.26, 0.2, 0.54], PANTS);
    gear(b, () => b.box([-0.23, -0.62, -0.25], [0.23, -0.57, 1.4], SKI));
    jacket();
    b.box([-0.42, 0.15, -0.2], [0.42, 0.8, 0.3], WHITE);
    b.box([-0.15, 0.8, -0.17], [0.15, 1.16, 0.15], WHITE);
    plain();
  } else if (pose === 'bench') {
    // on a bench at a hut: skis off, feet on the deck, elbows on the table, helmet off
    for (const s of [-1, 1]) {
      b.box([s * 0.16 - 0.1, 0.5, -0.12], [s * 0.16 + 0.1, 0.7, 0.44], PANTS);
      b.box([s * 0.16 - 0.09, 0.2, 0.3], [s * 0.16 + 0.09, 0.55, 0.47], PANTS);
      b.box([s * 0.16 - 0.09, 0, 0.26], [s * 0.16 + 0.09, 0.26, 0.56], BOOT);
    }
    jacket();
    slab(b, [0, 0.62, -0.02], [0, 1.26, 0.1], 0.26, 0.16, WHITE);
    for (const s of [-1, 1]) {
      slab(b, [s * 0.33, 1.18, 0.08], [s * 0.36, 0.92, 0.3], 0.08, 0.08, WHITE);
      slab(b, [s * 0.36, 0.92, 0.3], [s * 0.2, 0.9, 0.58], 0.07, 0.07, WHITE);
    }
    plain();
    b.box([-0.13, 1.3, -0.02], [0.13, 1.54, 0.25], SKIN);
    // a woolly hat in the jacket's colour
    jacket();
    b.box([-0.15, 1.5, -0.05], [0.15, 1.66, 0.27], WHITE);
    plain();
  } else if (pose === 'down') {
    // sat in the snow, legs out in front, propped on the hands
    for (const s of [-1, 1]) {
      slab(b, [s * 0.17, 0.2, 0], [s * 0.17, 0.42, 0.42], 0.11, 0.11, PANTS);
      slab(b, [s * 0.17, 0.42, 0.42], [s * 0.17, 0.22, 0.86], 0.1, 0.1, PANTS);
      b.box([s * 0.17 - 0.09, 0.08, 0.8], [s * 0.17 + 0.09, 0.36, 1.06], BOOT);
      b.push(M().makeTranslation(s * 0.2, 0.3, 0.98).multiply(M().makeRotationX(-0.9 - s * 0.12)).multiply(M().makeRotationY(s * 0.3)));
      b.box([-0.06, -0.02, -0.7], [0.06, 0.02, 1.05], SKI);
      b.pop();
    }
    jacket();
    slab(b, [0, 0.16, 0], [0, 0.78, -0.2], 0.26, 0.16, WHITE);
    for (const s of [-1, 1]) slab(b, [s * 0.33, 0.7, -0.18], [s * 0.44, 0.06, -0.5], 0.08, 0.08, WHITE);
    b.box([-0.15, 1.0, -0.4], [0.15, 1.18, -0.08], WHITE);
    plain();
    b.box([-0.13, 0.8, -0.37], [0.13, 1.02, -0.1], SKIN);
    b.box([-0.14, 0.92, -0.13], [0.14, 1.02, -0.07], GOGGLE);
    b.beam([0.6, 0.04, -0.3], [0.75, 0.04, 0.9], 0.02, POLE);
  } else if (pose === 'far') {
    // from across the valley a person is a dark pair of legs, a jacket and a head
    gear(b, () => b.box([-0.2, 0, -0.5], [0.2, 0.05, 0.6], SKI));
    b.box([-0.19, 0.05, -0.12], [0.19, 0.78, 0.14], PANTS);
    jacket();
    b.box([-0.3, 0.74, -0.16], [0.3, 1.36, 0.22], WHITE);
    b.box([-0.15, 1.36, -0.1], [0.15, 1.66, 0.2], WHITE);
  } else if (pose === 'ski') {
    figure(b, { skis: 'on', shin: 0.42, thigh: 0.75, feet: [0, 0], torso: 0.5, arms: [[0.95, 0.4], [0.95, 0.4]], poles: 1.05 });
  } else if (pose === 'pole1') {
    // reaching forward to plant the poles
    figure(b, { skis: 'on', shin: 0.2, thigh: 0.3, feet: [0, 0], torso: 0.42, arms: [[1.3, 0.14], [1.3, 0.14]], poles: -0.22 });
  } else if (pose === 'pole2') {
    // the push: folded over, arms driven back past the hips
    figure(b, { skis: 'on', shin: 0.3, thigh: 0.52, feet: [0, 0], torso: 0.82, arms: [[-0.55, 0.2], [-0.55, 0.2]], poles: 1.15 });
  } else if (pose === 'stand') {
    figure(b, { skis: 'on', shin: 0.1, thigh: 0.12, feet: [0, 0], torso: 0.07, arms: [[0.22, 0.3], [0.22, 0.3]], poles: 0.02 });
  } else if (pose === 'hike1' || pose === 'hike2') {
    // summer: on foot with a rucksack, arms swinging against the legs
    const fwd = pose === 'hike1' ? 1 : -1;
    figure(b, { skis: 'none', shin: 0, thigh: 0, feet: [0.27 * fwd, -0.27 * fwd], torso: 0.08, arms: [[-0.45 * fwd, 0.1], [0.45 * fwd, 0.1]], poles: null });
  } else if (pose === 'bike') {
    // summer: on a mountain bike, up on the pedals, weight back, elbows out
    const tyre = SKI;
    const frame = rgb('#c9ced3');
    for (const z of [-0.56, 0.6]) b.wheel([0, 0.35, z], [1, 0, 0], 0.35, 0.045, 10, tyre, rgb('#8f979e'));
    const seat: V3 = [0, 0.86, -0.24];
    const head: V3 = [0, 0.93, 0.4];
    const crank: V3 = [0, 0.33, 0.0];
    b.beam([0, 0.35, -0.56], seat, 0.035, frame);
    b.beam([0, 0.35, -0.56], crank, 0.035, frame);
    b.beam(seat, crank, 0.04, frame);
    b.beam(seat, head, 0.04, frame);
    b.beam(crank, head, 0.045, frame);
    b.beam(head, [0, 0.35, 0.6], 0.04, GOGGLE);
    b.box([-0.07, 0.86, -0.4], [0.07, 0.91, -0.14], GOGGLE);
    b.box([-0.32, 0.98, 0.36], [0.32, 1.02, 0.42], GOGGLE);
    // legs: one pedal forward, one back
    const hip: V3 = [0, 1.08, -0.2];
    [-1, 1].forEach((s2, leg) => {
      const foot: V3 = [s2 * 0.13, 0.34 + (leg ? 0.1 : -0.06), leg ? 0.16 : -0.16];
      const knee: V3 = [s2 * 0.14, 0.78, foot[2] + 0.18];
      slab(b, foot, knee, 0.09, 0.09, PANTS);
      slab(b, knee, [s2 * 0.12, hip[1], hip[2]], 0.1, 0.1, PANTS);
      b.box([foot[0] - 0.08, foot[1] - 0.1, foot[2] - 0.14], [foot[0] + 0.08, foot[1] + 0.04, foot[2] + 0.16], BOOT);
    });
    const neck: V3 = [0, 1.52, 0.2];
    jacket();
    slab(b, hip, neck, 0.25, 0.15, WHITE);
    for (const s2 of [-1, 1]) {
      const sh: V3 = [s2 * 0.3, 1.46, 0.16];
      const elbow: V3 = [s2 * 0.42, 1.22, 0.26];
      slab(b, sh, elbow, 0.075, 0.075, WHITE);
      slab(b, elbow, [s2 * 0.28, 1.02, 0.39], 0.07, 0.07, WHITE);
    }
    // a full helmet with a peak
    b.box([-0.16, 1.62, 0.08], [0.16, 1.84, 0.42], WHITE);
    b.box([-0.13, 1.8, 0.4], [0.13, 1.84, 0.54], WHITE);
    plain();
    b.box([-0.12, 1.56, 0.16], [0.12, 1.68, 0.4], SKIN);
    b.box([-0.13, 1.66, 0.36], [0.13, 1.74, 0.43], GOGGLE);
    slab(b, [0, hip[1] + 0.12, hip[2] - 0.1], [0, neck[1] - 0.06, neck[2] - 0.16], 0.17, 0.08, PACK);
  } else if (pose === 'town0' || pose === 'town1' || pose === 'town2') {
    // a villager about the lanes: standing, or in one of two strides
    const fwd = pose === 'town0' ? 0 : pose === 'town1' ? 1 : -1;
    figure(b, { skis: 'none', town: true, shin: 0, thigh: 0, feet: [0.24 * fwd, -0.24 * fwd], torso: 0.05, arms: [[-0.4 * fwd, 0.08], [0.4 * fwd, 0.08]], poles: null });
  } else {
    const fwd = pose === 'walk1' ? 1 : -1;
    figure(b, { skis: 'carried', shin: 0, thigh: 0, feet: [0.27 * fwd, -0.27 * fwd], torso: 0.06, arms: [[0.42 * fwd, 0.12], [1.5, 0.05]], poles: null });
  }
  b.forceGlow = null;
  b.forceSnow = null;
  return b.build();
}

export function createPersonMaterial(): THREE.MeshLambertNodeMaterial {
  const mat = new THREE.MeshLambertNodeMaterial();
  const aColor: N = attribute('aColor', 'vec3');
  const aData: N = attribute('aData', 'vec2');
  const inst: N = instanceColor;
  // (the jacket's colour; its red carries a sign that says whether the person has skis, see wearOf)
  const wear: N = abs(inst);
  // the renderer multiplies by the instance colour; apply it only to the jacket parts
  mat.colorNode = Fn(() => mix(aColor, aColor.mul(wear), aData.y).div(inst))();
  // under the floodlights a skier is lit like the snow around them
  mat.emissiveNode = Fn(() => mix(aColor, aColor.mul(wear), aData.y).mul(floodLight()).mul(0.9))();
  // someone on foot carries no skis: for them those parts fold away to nothing
  mat.positionNode = Fn(() => positionLocal.mul(float(1).sub(aData.x.mul(float(1).sub(step(0, inst.x))))))();
  applyWorldLighting(mat);
  return mat;
}

export interface GuestViews {
  group: THREE.Group;
  /** `dt` is real seconds, for the easing and the poling rhythm */
  update(dt: number, camera: THREE.Camera): void;
  /** people drawn in full and as specks, last frame */
  stats: { near: number; far: number };
}

const NEAR_POSES: PersonPose[] = ['ski', 'pole1', 'pole2', 'walk1', 'walk2', 'stand', 'down', 'bench', 'hike1', 'hike2', 'bike'];

/** A green disc with a white cross, the sign of first aid: it hangs over someone lying hurt in the snow until help comes. */
function buildBeacon(): THREE.BufferGeometry {
  const pos: number[] = [];
  const tint: number[] = [];
  const tri = (a: number[], b: number[], c: number[], col: number[]) => {
    pos.push(...a, ...b, ...c);
    tint.push(...col, ...col, ...col);
  };
  const white = [1, 1, 1];
  const green = [0.05, 0.42, 0.2];
  const sides = 20;
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    const b = ((i + 1) / sides) * Math.PI * 2;
    tri([0, 0, 0], [Math.cos(a), Math.sin(a), 0], [Math.cos(b), Math.sin(b), 0], green);
  }
  const bar = (w: number, h: number) => {
    tri([-w, -h, 0.02], [w, -h, 0.02], [w, h, 0.02], white);
    tri([-w, -h, 0.02], [w, h, 0.02], [-w, h, 0.02], white);
  };
  bar(0.62, 0.2);
  bar(0.2, 0.62);
  // a short stem down toward the person
  tri([-0.16, -0.94, 0], [0.16, -0.94, 0], [0, -1.6, 0], green);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('tint', new THREE.Float32BufferAttribute(tint, 3));
  return g;
}

/** Everyone on the mountain who is not sitting on a lift. */
export function createGuests(world: World, people: People, material: THREE.Material, opts: { near: number; cap: number }): GuestViews {
  const group = new THREE.Group();
  const meshes = new Map<PersonPose, THREE.InstancedMesh>();
  const make = (pose: PersonPose, cap: number, shadow: boolean) => {
    const mesh = new THREE.InstancedMesh(buildPerson(pose), material, cap);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3);
    mesh.castShadow = shadow;
    mesh.frustumCulled = false;
    mesh.count = 0;
    meshes.set(pose, mesh);
    group.add(mesh);
    return mesh;
  };
  for (const p of NEAR_POSES) make(p, opts.cap, true);
  const far = make('far', 6200, false);
  const order: PersonPose[] = [...NEAR_POSES, 'far'];
  const list = order.map((p) => meshes.get(p)!);
  const counts = new Int32Array(order.length);
  const FAR = order.length - 1;

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3(PERSON_SCALE, PERSON_SCALE, PERSON_SCALE);
  // specks are drawn a little bigger still, or they vanish between pixels
  const sclFar = new THREE.Vector3(PERSON_SCALE * 1.25, PERSON_SCALE * 1.25, PERSON_SCALE * 1.25);
  const stats = { near: 0, far: 0 };
  let clock = 0;

  // the sign over anyone hurt: unlit and held at about the same size on screen, so it is seen from across the valley
  const beaconMaterial = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  beaconMaterial.colorNode = vec4((attribute('tint', 'vec3') as N).mul(U.overlayGain), 1);
  beaconMaterial.fog = false;
  const BEACONS = 12;
  const beacons = new THREE.InstancedMesh(buildBeacon(), beaconMaterial, BEACONS);
  beacons.frustumCulled = false;
  beacons.count = 0;
  beacons.renderOrder = 5;
  group.add(beacons);
  const sclBeacon = new THREE.Vector3();

  const update = (dt: number, camera: THREE.Camera) => {
    clock += dt;
    counts.fill(0);
    let hurt = 0;
    const k = Math.min(1, dt * 11);
    const cx = camera.position.x;
    const cy = camera.position.y;
    const cz = camera.position.z;
    const near2 = opts.near * opts.near;
    for (const g of people.guests) {
      if (g.state === GuestState.Ride || g.state === GuestState.Gone || g.pose === POSE.inside) continue;
      const want = Math.atan2(g.hx, g.hz);
      if (Number.isNaN(g.ry) || g.pose === POSE.sit) {
        g.rx = g.x;
        g.rz = g.z;
        g.rh = want;
      } else {
        g.rx += (g.x - g.rx) * k;
        g.rz += (g.z - g.rz) * k;
        let d = want - g.rh;
        if (d > Math.PI) d -= Math.PI * 2;
        else if (d < -Math.PI) d += Math.PI * 2;
        g.rh += d * k;
      }
      const y = world.heightAt(g.rx, g.rz);
      g.ry = y;
      const d2 = (g.rx - cx) ** 2 + (y - cy) ** 2 + (g.rz - cz) ** 2;
      if (g.hurtFor > 0 && hurt < BEACONS) {
        const size = Math.max(1.1, Math.sqrt(d2) / 55) * (1 + 0.1 * Math.sin(clock * 5));
        pos.set(g.rx, y + 2.2 + size * 1.7, g.rz);
        sclBeacon.set(size, size, size);
        m.compose(pos, camera.quaternion, sclBeacon);
        beacons.setMatrixAt(hurt++, m);
      }
      let slot: number;
      if (d2 > near2) {
        slot = FAR;
        if (counts[FAR] >= 6200) continue;
        pos.set(g.rx, y, g.rz);
        e.set(0, g.rh, 0, 'YXZ');
        q.setFromEuler(e);
        m.compose(pos, q, sclFar);
      } else {
        const beat = (clock * 1.5 + g.id * 0.37) % 1 < 0.5;
        if (g.pose === POSE.ski) slot = 0;
        else if (g.pose === POSE.pole) slot = beat ? 1 : 2;
        else if (g.pose === POSE.walk) slot = ((clock * 2 + g.id * 0.37) % 1 < 0.5 ? 3 : 4) + (g.kind !== ON_SKIS ? 5 : 0);
        else if (g.pose === POSE.down) slot = 6;
        else if (g.pose === POSE.sit) slot = 7;
        else if (g.pose === POSE.bike) slot = 10;
        else slot = 5;
        if (counts[slot] >= opts.cap) continue;
        let pitch = 0;
        if (slot <= 2 || slot === 10) {
          // stand square to the slope under the skis (or the wheels)
          const ahead = world.heightAt(g.rx + Math.sin(g.rh) * 1.6, g.rz + Math.cos(g.rh) * 1.6);
          pitch = Math.atan((y - ahead) / 1.6) * 0.85;
        }
        pos.set(g.rx, y + 0.04, g.rz);
        e.set(pitch, g.rh, g.lean, 'YXZ');
        q.setFromEuler(e);
        m.compose(pos, q, scl);
      }
      const mesh = list[slot];
      const i = counts[slot]++;
      mesh.setMatrixAt(i, m);
      wearOf(g, mesh.instanceColor!, i);
    }
    stats.near = 0;
    for (let s = 0; s < list.length; s++) {
      const mesh = list[s];
      mesh.count = counts[s];
      mesh.visible = counts[s] > 0;
      if (counts[s]) {
        mesh.instanceMatrix.needsUpdate = true;
        mesh.instanceColor!.needsUpdate = true;
      }
      if (s !== FAR) stats.near += counts[s];
    }
    stats.far = counts[FAR];
    beacons.count = hurt;
    beacons.visible = hurt > 0;
    if (hurt) beacons.instanceMatrix.needsUpdate = true;
  };

  return { group, update, stats };
}
