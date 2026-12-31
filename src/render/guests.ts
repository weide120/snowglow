import * as THREE from 'three/webgpu';
import { sendInstances } from './tune';
import { Fn, abs, attribute, dot, float, fract, instanceColor, mix, positionGeometry, positionLocal, referenceAttribute, sin, step, uniform, varying, vec3, vec4 } from 'three/tsl';
import { World } from '../gen/terrain';
import { Guest, GuestState, POSE, People } from '../sim/people';
import { SKI as ON_SKIS, XC } from '../sim/network';
import { applyWorldLighting } from './lighting';
import { PersonPose, buildPerson } from './figures';
import { RGB, rgb } from './meshBuilder';
import { Spray, createSpray } from './spray';
import { Tracks, Under } from './tracks';
import { N, U, floodLight } from './shared';

export const JACKETS = ['#e2483d', '#2d7fd3', '#f2b632', '#3aa66a', '#9a56c9', '#f08a3c', '#23b7c4', '#e85f9c', '#f4f1ea', '#30343b', '#b7e04a'];
const JACKET_RGB = JACKETS.map((hex) => {
  const c = new THREE.Color(hex);
  return [Math.max(c.r, 0.02), Math.max(c.g, 0.02), Math.max(c.b, 0.02)] as RGB;
});
/**
 * The jacket a guest wears, as linear colour. No two are quite the same shade: from the shade the
 * material works out the rest of what each person wears, and how tall they are (see createPersonMaterial).
 */
export const jacketOf = (look: number): RGB => {
  const c = JACKET_RGB[look % JACKET_RGB.length];
  const own = (k: number): number => 0.94 + 0.12 * ((look * k) % 1);
  return [c[0] * own(0.6180339), c[1] * own(0.7548776), c[2] * own(0.5698402)];
};
/**
 * The colour an instance of a person is given: the jacket, and what they have on their feet.
 * Whoever has no skis is marked by a red below nought, which the material reads to fold the skis
 * and poles away; whoever rides a snowboard by a green below nought, which brings the board out.
 * The colour itself is taken without its signs. (At a rink, on a platform, in the baths' garden
 * the skis and the board are left at the door.)
 */
export function wearOf(g: { look: number; kind: number; board?: boolean; at?: { kind: string } | null }, out: THREE.InstancedBufferAttribute, i: number): void {
  const look = g.look;
  const known = look >= 0 && look < LOOKS && Math.floor(look) === look;
  const c = known ? null : jacketOf(look);
  const r = c ? c[0] : WORN[look * 3];
  const gr = c ? c[1] : WORN[look * 3 + 1];
  const b = c ? c[2] : WORN[look * 3 + 2];
  const geared = (g.kind === ON_SKIS || g.kind === XC) && !(g.at && g.at.kind !== 'kinder');
  out.setXYZ(i, geared && !g.board ? r : -r, geared && g.board ? -gr : gr, b);
}
/** The looks the simulation hands out, and the jacket of each: this is asked for every person in every frame. */
const LOOKS = 997;
const WORN = new Float64Array(LOOKS * 3);
for (let look = 0; look < LOOKS; look++) WORN.set(jacketOf(look), look * 3);

/** People are drawn larger than life so they read from a tycoon camera. */
export const PERSON_SCALE = 1.6;

/** The clock everybody walks by, s: it stands while the game does. */
export const stepClock: N = uniform(0);
/** How warm it is in the valley, °C: people dress for it. */
export const airWarmth: N = uniform(0);
const BARE = rgb('#e8b391');

/** Trousers; helmets and hats; the bright things (scarf, stripe, goggles, skis). */
const LEGWEAR = ['#262e42', '#1c1e23', '#474e5b', '#5c4a38', '#8a94a0'].map(rgb);
const HATS = ['#f1f0ec', '#23262b', '#c23a31', '#2f6db0', '#e3a92f'].map(rgb);
const BRIGHTS = ['#f0b430', '#e7e4dc', '#e2583a', '#2fb3bd', '#7ec04a'].map(rgb);

export function createPersonMaterial(): THREE.MeshLambertNodeMaterial {
  const mat = new THREE.MeshLambertNodeMaterial();
  const aColor: N = attribute('aColor', 'vec3');
  const aData: N = attribute('aData', 'vec2');
  const aSwing: N = attribute('aSwing', 'vec4');
  const inst: N = instanceColor;
  // (the jacket's colour; its red carries a sign that says whether the person has skis, see wearOf)
  const wear: N = abs(inst);
  // what else is this person's own follows from the exact shade of their jacket
  const own = (a: number, b: number, c: number): N => fract(sin(dot(wear, vec3(a, b, c))).mul(4375.85));
  const own1: N = own(127.1, 311.7, 74.7);
  const own2: N = own(269.5, 183.3, 246.1);
  const own3: N = own(113.5, 271.9, 124.6);
  const pick = (list: RGB[], at: N): N => {
    let out: N = vec3(...list[0]);
    for (let i = 1; i < list.length; i++) out = mix(out, vec3(...list[i]), step(i / list.length, at));
    return out;
  };
  // some have their jacket sleeves up at ten degrees, others not before fifteen
  const warm: N = step(own2.mul(5).add(10), airWarmth);
  // (all of it settled at the corners of the triangles: nothing of it changes across one)
  const colour: N = varying(
    Fn(() => {
      const whose: N = aData.y;
      const is = (k: number): N => step(k - 0.5, whose).mul(step(whose, k + 0.5));
      // some go in trousers of the jacket's colour, a shade darker, and some in a helmet of it
      const legs = mix(pick(LEGWEAR, own1.mul(1.25).min(0.999)), wear.mul(0.42), step(0.8, own1));
      const hat = mix(pick(HATS, own2.mul(1.35).min(0.999)), wear, step(0.74, own2));
      const tint: N = vec3(1).toVar();
      tint.assign(mix(tint, wear, is(1)));
      tint.assign(mix(tint, legs, is(2)));
      tint.assign(mix(tint, hat, is(3)));
      tint.assign(mix(tint, pick(BRIGHTS, own3), is(4).add(is(6)).add(is(9)).add(is(10))));
      tint.assign(mix(tint, wear, is(7)));
      return mix(aColor.mul(tint), vec3(...BARE), is(5).add(is(6)).add(is(7)).mul(warm));
    })(),
  );
  // the renderer multiplies by the instance colour: divide it out again
  mat.colorNode = colour.div(inst);
  // under the floodlights a skier is lit like the snow around them
  mat.emissiveNode = Fn(() => colour.mul(floodLight()).mul(0.9))();
  mat.positionNode = Fn(() => {
    // someone on foot carries no skis: for them those parts fold away to nothing; and a board is there only for those who ride one
    const isBoard: N = step(1.5, aData.x);
    const isSkis: N = step(0.5, aData.x).sub(isBoard);
    const there: N = float(1).sub(isSkis.mul(float(1).sub(step(0, inst.x)))).sub(isBoard.mul(step(0, inst.y)));
    // goggles go with skis and boards, bobbles with the cold
    const geared: N = step(0, inst.x).max(float(1).sub(step(0, inst.y)));
    const goggles: N = step(7.5, aData.y).mul(step(aData.y, 9.5));
    const worn: N = float(1).sub(goggles.mul(float(1).sub(geared))).sub(step(9.5, aData.y).mul(warm));
    // the swing from one end of the movement to the other, each in their own time; on foot, up and down with it
    const beat: N = sin(stepClock.mul(abs(aSwing.w)).mul(own2.mul(0.16).add(0.92)).add(own1.mul(6.2832)));
    const rise: N = float(1).sub(beat.mul(beat)).mul(0.045).mul(step(aSwing.w, -0.01));
    const at: N = positionGeometry.add(aSwing.xyz.mul(beat.mul(0.5).add(0.5))).add(vec3(0, rise, 0));
    // tall and short, broad and slight
    const tall = own3.mul(0.17).add(0.9);
    const broad = own1.mul(0.16).add(0.93);
    const own: N = at.mul(vec3(broad, tall, broad)).mul(there).mul(worn);
    // three.js has put the person in their place by now (positionLocal): what changed about them is turned the way they face, and added
    const place: N = referenceAttribute('instanceMatrix', 'mat4');
    return positionLocal.add(place.mul(vec4(own.sub(positionGeometry), 0)).xyz);
  })();
  applyWorldLighting(mat);
  return mat;
}

export type { PersonPose } from './figures';
export { buildPerson } from './figures';

export interface GuestViews {
  group: THREE.Group;
  /** `dt` is real seconds, for the easing; `going` whether the game runs (or everybody stands still in mid-step) */
  update(dt: number, camera: THREE.Camera, going: boolean): void;
  /** people drawn in full and as specks, last frame */
  stats: { near: number; far: number };
}

const POSES: PersonPose[] = ['ski', 'pole', 'walk', 'hike', 'rest', 'stand', 'down', 'bench', 'bike', 'board', 'push', 'carry', 'boardSit', 'stride'];
const at = Object.fromEntries(POSES.map((p, i) => [p, i])) as Record<PersonPose, number>;
/** Within this share of the near distance people are drawn rounded, beyond it in a few boxes. */
const FINE = 0.17;
const FINE_CAP = 700;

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
export function createGuests(world: World, people: People, material: THREE.Material, opts: { near: number; cap: number }, tracks?: { tracks: Tracks; under: (g: Guest) => Under }): GuestViews {
  const group = new THREE.Group();
  const make = (pose: PersonPose, cap: number, fine: boolean, shadow: boolean) => {
    const mesh = new THREE.InstancedMesh(buildPerson(pose, fine), material, cap);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3);
    mesh.castShadow = shadow;
    mesh.frustumCulled = false;
    mesh.count = 0;
    group.add(mesh);
    return mesh;
  };
  // each pose twice, rounded and plain, and one figure for the far side of the valley
  const N1 = POSES.length;
  const FAR = N1 * 2;
  const list = [...POSES.map((p) => make(p, FINE_CAP, true, true)), ...POSES.map((p) => make(p, opts.cap, false, true)), make('far', 6200, false, false)];
  const counts = new Int32Array(list.length);
  const spray: Spray = createSpray(world);
  group.add(spray.mesh);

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

  const update = (dt: number, camera: THREE.Camera, going: boolean) => {
    clock += dt;
    if (going) stepClock.value += Math.min(0.1, dt);
    counts.fill(0);
    let hurt = 0;
    const k = Math.min(1, dt * 11);
    const cx = camera.position.x;
    const cy = camera.position.y;
    const cz = camera.position.z;
    const near2 = opts.near * opts.near;
    const fine2 = near2 * FINE * FINE;
    for (const g of people.guests) {
      if (g.state === GuestState.Ride || g.state === GuestState.Gone || g.pose === POSE.inside) {
        tracks?.tracks.lift(g);
        continue;
      }
      const want = Math.atan2(g.hx, g.hz);
      if (Number.isNaN(g.ry) || g.pose === POSE.sit) {
        g.rx = g.x;
        g.rz = g.z;
        g.rh = want;
        g.rl = g.lean;
      } else {
        g.rx += (g.x - g.rx) * k;
        g.rz += (g.z - g.rz) * k;
        let d = want - g.rh;
        if (d > Math.PI) d -= Math.PI * 2;
        else if (d < -Math.PI) d += Math.PI * 2;
        g.rh += d * k * 0.75;
        // (they come over from one edge to the other, not at a stroke)
        g.rl += (g.lean - g.rl) * Math.min(1, dt * 7);
      }
      // (on a platform out over the drop, a bridge, the ice of a rink: at its height, not the ground's)
      const y = Number.isNaN(g.deck) ? world.heightAt(g.rx, g.rz) : g.deck;
      g.ry = y;
      const d2 = (g.rx - cx) ** 2 + (y - cy) ** 2 + (g.rz - cz) ** 2;
      if (tracks && going) {
        const onSkis = g.kind === ON_SKIS && (g.pose === POSE.ski || g.pose === POSE.pole);
        if (onSkis || (g.pose === POSE.walk && Number.isNaN(g.deck))) tracks.tracks.pass(g, g.rx, g.rz, g.rh, !onSkis ? 'boots' : g.board ? 'board' : 'skis', d2, () => tracks.under(g));
      }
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
        const boarding = g.board && g.kind === ON_SKIS && !g.at;
        if (g.pose === POSE.ski) slot = boarding ? at.board : at.ski;
        else if (g.pose === POSE.pole) slot = boarding ? at.push : at.pole;
        else if (g.pose === POSE.walk) slot = boarding ? at.carry : g.kind !== ON_SKIS && g.kind !== XC ? at.hike : at.walk;
        else if (g.pose === POSE.stride) slot = at.stride;
        else if (g.pose === POSE.down) slot = boarding ? at.boardSit : at.down;
        else if (g.pose === POSE.sit) slot = at.bench;
        else if (g.pose === POSE.bike) slot = at.bike;
        else slot = g.kind !== ON_SKIS && g.kind !== XC ? at.rest : at.stand;
        const onSnow = slot === at.ski || slot === at.pole || slot === at.board || slot === at.push || slot === at.stride || slot === at.bike;
        const inTrack = slot === at.stride;
        if (d2 < fine2) {
          // snow off the edges: the harder the turn and the faster, the more of it
          const cut = Math.abs(g.rl) * Math.min(1.4, g.speed / 9);
          if (going && (slot === at.ski || slot === at.board) && cut > 0.06 && Math.random() < cut * dt * 95) {
            const sx = Math.sin(g.rh);
            const sz = Math.cos(g.rh);
            const out = g.rl > 0 ? 1 : -1;
            const v = Math.min(7, g.speed) * 0.28;
            spray.throw(g.rx - sx * 0.9 + sz * out * 0.35, y + 0.18, g.rz - sz * 0.9 - sx * out * 0.35, sx * v + sz * out * (1.2 + cut * 3), 1 + cut * 2.4 + Math.random(), sz * v - sx * out * (1.2 + cut * 3), 0.26 + cut * 0.75);
          }
          if (counts[slot] >= FINE_CAP) slot += N1;
        } else slot += N1;
        if (slot >= N1 && counts[slot] >= opts.cap) continue;
        let pitch = 0;
        if (onSnow && Number.isNaN(g.deck)) {
          // stand square to the slope under the skis (or the wheels)
          const ahead = world.heightAt(g.rx + Math.sin(g.rh) * 1.6, g.rz + Math.cos(g.rh) * 1.6);
          pitch = Math.atan((y - ahead) / 1.6) * 0.85;
        }
        // (in the tracks of a cross-country track: on the pressed snow, which lies above the ground)
        pos.set(g.rx, y + (inTrack ? 0.29 : 0.04), g.rz);
        e.set(pitch, g.rh, g.rl, 'YXZ');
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
        sendInstances(mesh);
      }
      if (s !== FAR) stats.near += counts[s];
    }
    spray.update(going ? dt : 0);
    stats.far = counts[FAR];
    beacons.count = hurt;
    beacons.visible = hurt > 0;
    if (hurt) sendInstances(beacons);
  };

  return { group, update, stats };
}
