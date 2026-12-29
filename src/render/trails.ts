import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, float, length, max, min, positionLocal, vec3, vec4 } from 'three/tsl';
import { World } from '../gen/terrain';
import { PATH_CLEAR, RUN_STEP, Resort, Run, bikeLineOffset, sharedLineOffset } from '../sim/resort';
import { MeshBuilder, RGB, SURF, V3, rgb, scaleRgb } from './meshBuilder';
import { N, U } from './shared';

/**
 * Trails, drawn on the ground: a trodden path of earth for walkers, a narrower, darker line
 * with banked turns where bikes ride, and the line bikes take down a piste that has been turned
 * over to them. A signpost stands at each end of a trail the year round; the path itself is
 * seen where it is open today: bare earth, or a track rolled in the snow where the owner keeps
 * it open through the winter; a cross-country track is a band of pressed snow with two pairs of
 * grooves. Under the snow there is nothing to see.
 */
export interface Trails {
  group: THREE.Group;
  /** the trails and the summer uses of the runs changed */
  sync(resort: Resort): void;
  setSummer(on: boolean): void;
}

// (yellower than earth is: the sky's blue light on a level surface greys it to the tan of a trodden path)
const EARTH = rgb('#9a8446');
const WORN = rgb('#bfa661');
/** a path kept open in winter: a track rolled in the snow, a shade greyer than what lies beside it */
const PACKED = rgb('#d9e0e8');
const TRACK = rgb('#c6cfda');
/** a cross-country track: the band a machine has pressed, and the grooves of the two pairs of tracks set in it */
const PRESSED = rgb('#e3e9f0');
const GROOVE = rgb('#9fb0c4');
const EDGE = rgb('#b9c6d6');
/** on the planning map a trail is a band in the colour of its grade, as a piste is (black lifted to slate, to show over forest) */
const AID: RGB[] = [rgb('#3fb45f'), rgb('#2f7fe0'), rgb('#e2483d'), rgb('#565e6c')];
const AID_HALF = 3.4;
const DIRT = rgb('#74593f');
const BERM = rgb('#65492f');
const POST = rgb('#5a4130');
const YELLOW = rgb('#f2c531');
const SIGN_RED = rgb('#c8402f');
const SIGN_WHITE = rgb('#f2f0e8');
const UP: V3 = [0, 1, 0];


export function createTrails(world: World, material: THREE.Material): Trails {
  const group = new THREE.Group();
  let paths: THREE.Mesh | null = null;
  let signs: THREE.Mesh | null = null;
  let aid: THREE.Mesh | null = null;
  let key = '';
  // the planning band: unlit, and there only while the run map is up (fainter in winter, when the trails lie under snow)
  const season = float(1) as N;
  const aidMat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  aidMat.colorNode = vec4((attribute('tint', 'vec3') as N).mul(U.overlayGain), 1);
  aidMat.opacityNode = (U.runMap as N).mul(0.82).mul(season);
  {
    // seen from far off the band is drawn wider, so a trail does not thin to nothing on the map, and it is lifted over the treetops it runs under
    const far: N = max(float(1), length((cameraPosition as N).sub(positionLocal)).div(650));
    const side = attribute('side', 'vec3') as N;
    aidMat.positionNode = (positionLocal as N).add(side.mul(far.mul(AID_HALF))).add(vec3(0, min(float(17), far.sub(1).mul(9)), 0));
  }
  aidMat.fog = false;
  const seasonU = season as unknown as { value: number };

  /** A strip laid on the ground along a line of x,z points, `half` wide either side, each edge following the ground under it. */
  const strip = (b: MeshBuilder, line: number[], half: number, col: RGB, mid: RGB | null, lift: number): void => {
    const n = line.length / 2;
    const at = (i: number, o: number, up: number): V3 => {
      const a = Math.max(0, i - 1);
      const c = Math.min(n - 1, i + 1);
      let tx = line[c * 2] - line[a * 2];
      let tz = line[c * 2 + 1] - line[a * 2 + 1];
      const l = Math.hypot(tx, tz) || 1;
      tx /= l;
      tz /= l;
      const x = line[i * 2] - tz * o;
      const z = line[i * 2 + 1] + tx * o;
      return [x, world.heightAt(x, z) + up, z];
    };
    for (let i = 0; i + 1 < n; i++) {
      const tone = i % 2 ? col : scaleRgb(col, 0.94);
      if (mid) {
        // trodden pale down the middle, darker at the edges where the grass begins
        b.quad(at(i, -half, lift), at(i + 1, -half, lift), at(i + 1, -half * 0.4, lift + 0.03), at(i, -half * 0.4, lift + 0.03), tone, UP);
        b.quad(at(i, -half * 0.4, lift + 0.03), at(i + 1, -half * 0.4, lift + 0.03), at(i + 1, half * 0.4, lift + 0.03), at(i, half * 0.4, lift + 0.03), i % 2 ? mid : scaleRgb(mid, 0.95), UP);
        b.quad(at(i, half * 0.4, lift + 0.03), at(i + 1, half * 0.4, lift + 0.03), at(i + 1, half, lift), at(i, half, lift), tone, UP);
      } else b.quad(at(i, -half, lift), at(i + 1, -half, lift), at(i + 1, half, lift), at(i, half, lift), tone, UP);
    }
  };

  /** A run's centre line as x,z points every 3 m, pushed sideways by `off(s)` metres. */
  const lineOf = (r: Run, off: ((s: number) => number) | null): number[] => {
    const out: number[] = [];
    for (let i = 0; i < r.count; i++) {
      const a = Math.max(0, i - 1);
      const c = Math.min(r.count - 1, i + 1);
      let tx = r.line[c * 3] - r.line[a * 3];
      let tz = r.line[c * 3 + 2] - r.line[a * 3 + 2];
      const l = Math.hypot(tx, tz) || 1;
      tx /= l;
      tz /= l;
      for (const f of i + 1 < r.count ? [0, 0.5] : [0]) {
        const j = Math.min(r.count - 1, i + 1);
        const x = r.line[i * 3] + (r.line[j * 3] - r.line[i * 3]) * f;
        const z = r.line[i * 3 + 2] + (r.line[j * 3 + 2] - r.line[i * 3 + 2]) * f;
        const o = off ? off((i + f) * RUN_STEP) : 0;
        out.push(x - tz * o, z + tx * o);
      }
    }
    return out;
  };

  /** A signpost: yellow fingers for a footpath, a red-and-white board where bikes ride. */
  const signpost = (b: MeshBuilder, x: number, z: number, ry: number, walk: boolean, bike: boolean): void => {
    const y = world.heightAt(x, z);
    b.push(new THREE.Matrix4().makeTranslation(x, y, z).multiply(new THREE.Matrix4().makeRotationY(ry)));
    b.surf = SURF.boards;
    b.box([-0.09, -0.5, -0.09], [0.09, 3.3, 0.09], POST, POST, 0.6);
    b.surf = SURF.paint;
    let top = 3.1;
    if (walk) {
      for (const [s, yy] of [[1, 2.75], [-1, 2.3]] as [number, number][]) {
        b.box([s > 0 ? 0.09 : -1.25, yy, -0.04], [s > 0 ? 1.25 : -0.09, yy + 0.32, 0.04], YELLOW, YELLOW, 0.3);
        // the point of the finger
        b.box([s > 0 ? 1.25 : -1.45, yy + 0.08, -0.04], [s > 0 ? 1.45 : -1.25, yy + 0.24, 0.04], YELLOW, YELLOW, 0.3);
      }
      top = 2.2;
    }
    if (bike) {
      b.box([-0.42, top - 0.75, 0.06], [0.42, top - 0.05, 0.12], SIGN_WHITE, SIGN_WHITE, 0.3);
      b.box([-0.42, top - 0.28, 0.12], [0.42, top - 0.05, 0.14], SIGN_RED);
      // a bike, in two wheels and a bar
      b.wheel([-0.18, top - 0.52, 0.14], [0, 0, 1], 0.11, 0.012, 8, rgb('#24303a'));
      b.wheel([0.18, top - 0.52, 0.14], [0, 0, 1], 0.11, 0.012, 8, rgb('#24303a'));
      b.box([-0.18, top - 0.5, 0.13], [0.18, top - 0.46, 0.15], rgb('#24303a'));
    }
    b.surf = SURF.plain;
    b.pop();
  };

  const mesh = (b: MeshBuilder): THREE.Mesh => {
    const m = new THREE.Mesh(b.build(), material);
    m.castShadow = false;
    m.receiveShadow = true;
    m.frustumCulled = false;
    return m;
  };

  return {
    group,
    setSummer(on) {
      seasonU.value = on ? 1 : 0.4;
    },
    sync(resort) {
      const k = [...resort.trails.map((t) => `t${t.id}:${t.summerUse}:${t.use}:${t.white >= PATH_CLEAR ? 1 : 0}:${t.count}:${Math.round(t.line[0])},${Math.round(t.line[2])}`), ...resort.runs.filter((r) => r.summerUse === 'bike' || r.summerUse === 'both').map((r) => `r${r.use}:${r.white >= PATH_CLEAR ? 1 : 0}:${r.id}:${r.count}:${r.width}`)].join(';');
      if (k === key) return;
      key = k;
      for (const m of [paths, signs, aid]) {
        if (!m) continue;
        group.remove(m);
        m.geometry.dispose();
      }
      paths = null;
      signs = null;
      aid = null;
      const ap: number[] = [];
      const ac: number[] = [];
      const as: number[] = [];
      const ai: number[] = [];
      const pb = new MeshBuilder();
      const sb = new MeshBuilder();
      let any = false;
      let anySign = false;
      for (const t of resort.trails) {
        if (t.count < 2) continue;
        const walk = t.summerUse !== 'bike';
        const bike = t.summerUse !== 'walk';
        const line = lineOf(t, null);
        {
          // the band for the map: two edges that follow the ground, in the colour of the trail's grade
          const n = line.length / 2;
          const base = ap.length / 3;
          const c = AID[t.cls] ?? AID[0];
          for (let i = 0; i < n; i++) {
            const a = Math.max(0, i - 1);
            const d = Math.min(n - 1, i + 1);
            const tx = line[d * 2] - line[a * 2];
            const tz = line[d * 2 + 1] - line[a * 2 + 1];
            const l = Math.hypot(tx, tz) || 1;
            for (const o of [-AID_HALF, AID_HALF]) {
              const x = line[i * 2] - (tz / l) * o;
              const z = line[i * 2 + 1] + (tx / l) * o;
              // (the shader moves each vertex out from the middle of the path to its edge)
              ap.push(line[i * 2], Math.max(world.heightAt(x, z), world.heightAt(line[i * 2], line[i * 2 + 1])) + 0.7, line[i * 2 + 1]);
              as.push((-tz / l) * Math.sign(o), 0, (tx / l) * Math.sign(o));
              ac.push(c[0], c[1], c[2]);
            }
            if (i + 1 < n) ai.push(base + i * 2, base + i * 2 + 2, base + i * 2 + 1, base + i * 2 + 1, base + i * 2 + 2, base + i * 2 + 3);
          }
        }
        // (the path itself is seen where it is open today: bare earth, or a track rolled in the snow)
        const open = t.use === 'path';
        const snowy = t.white >= PATH_CLEAR;
        if (open) any = true;
        if (t.use === 'track') {
          // pressed snow from edge to edge, and a pair of grooves on either side: one for each way
          any = true;
          strip(pb, line, 2.4, PRESSED, null, 0.22);
          for (const side of [-1.15, 1.15]) for (const o of [-0.14, 0.14]) strip(pb, lineOf(t, () => side + o), 0.05, GROOVE, null, 0.26);
          // and the low ridge the machine leaves at either edge, which is what shows it from far off
          for (const side of [-2.4, 2.4]) strip(pb, lineOf(t, () => side), 0.16, EDGE, null, 0.25);
        }
        if (open && snowy) strip(pb, line, bike && walk ? 2.0 : 1.6, PACKED, TRACK, 0.24);
        else if (open && walk) strip(pb, line, bike ? 2.0 : 1.6, EARTH, WORN, 0.2);
        if (open && bike && !snowy) {
          // the bikes' own line, worn dark into the path (or the whole of it, where nobody walks)
          strip(pb, walk ? lineOf(t, sharedLineOffset) : line, walk ? 0.5 : 1.0, DIRT, null, walk ? 0.27 : 0.2);
          if (!walk) {
            // a bank on the outside of the sharper turns
            for (let i = 2; i < t.count - 2; i += 2) {
              const ax = t.line[i * 3] - t.line[(i - 2) * 3];
              const az = t.line[i * 3 + 2] - t.line[(i - 2) * 3 + 2];
              const bx = t.line[(i + 2) * 3] - t.line[i * 3];
              const bz = t.line[(i + 2) * 3 + 2] - t.line[i * 3 + 2];
              const turn = (ax * bz - az * bx) / ((Math.hypot(ax, az) || 1) * (Math.hypot(bx, bz) || 1));
              if (Math.abs(turn) < 0.2) continue;
              const l = Math.hypot(bx, bz) || 1;
              const s = turn > 0 ? -1 : 1;
              const x = t.line[i * 3] - (bz / l) * 1.5 * s;
              const z = t.line[i * 3 + 2] + (bx / l) * 1.5 * s;
              const y = world.heightAt(x, z);
              pb.push(new THREE.Matrix4().makeTranslation(x, y, z).multiply(new THREE.Matrix4().makeRotationY(Math.atan2(bx, bz))));
              pb.box([-0.5 * s - 0.5, -0.3, -2.4], [-0.5 * s + 0.5, 0.75, 2.4], BERM, DIRT);
              pb.pop();
            }
          }
        }
        // a signpost at each end, turned along the path
        for (const i of [0, t.count - 1]) {
          const j = i === 0 ? 1 : t.count - 2;
          const dx = t.line[j * 3] - t.line[i * 3];
          const dz = t.line[j * 3 + 2] - t.line[i * 3 + 2];
          const l = Math.hypot(dx, dz) || 1;
          signpost(sb, t.line[i * 3] - (dz / l) * 2.6, t.line[i * 3 + 2] + (dx / l) * 2.6, Math.atan2(dx, dz) + Math.PI / 2, walk, bike);
          anySign = true;
        }
      }
      // pistes given to the bikes: the line they have worn, swinging from side to side down the meadow
      for (const r of resort.runs) {
        if (r.count < 2 || (r.summerUse !== 'bike' && r.summerUse !== 'both')) continue;
        // (the line the bikes wear is there while the run is a path and the ground is clear)
        if (r.use === 'path' && r.white < PATH_CLEAR) {
          any = true;
          strip(pb, lineOf(r, (s) => bikeLineOffset(s, r.width)), 1.05, DIRT, null, 0.2);
        }
        const dx = r.line[3] - r.line[0];
        const dz = r.line[5] - r.line[2];
        const l = Math.hypot(dx, dz) || 1;
        signpost(sb, r.line[0] - (dz / l) * (r.width / 2 - 2), r.line[2] + (dx / l) * (r.width / 2 - 2), Math.atan2(dx, dz) + Math.PI / 2, false, true);
        anySign = true;
      }
      if (any) {
        paths = mesh(pb);
        group.add(paths);
      }
      if (ap.length) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(ap, 3));
        g.setAttribute('tint', new THREE.Float32BufferAttribute(ac, 3));
        g.setAttribute('side', new THREE.Float32BufferAttribute(as, 3));
        g.setIndex(ai);
        aid = new THREE.Mesh(g, aidMat);
        aid.frustumCulled = false;
        aid.renderOrder = 3;
        group.add(aid);
      }
      if (anySign) {
        signs = mesh(sb);
        signs.castShadow = true;
        group.add(signs);
      }
    },
  };
}
