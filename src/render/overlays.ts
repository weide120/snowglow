import * as THREE from 'three/webgpu';
import { attribute, float, vec4 } from 'three/tsl';
import { CELL, World } from '../gen/terrain';
import { LIFT_TYPES } from '../sim/liftTypes';
import { GradePlan, LiftPlan, Run, RunPlan, cableSag, gradeClass, stationPad, trackClass, trailClass } from '../sim/resort';
import { MeshBuilder, RGB, rgb } from './meshBuilder';
import { N, U } from './shared';

/** Piste colours, shared by the previews, the markers and the panel. */
export const CLASS_HEX = ['#3fb45f', '#2f7fe0', '#e2483d', '#23272d'];
const CLASS_RGB: RGB[] = CLASS_HEX.map((h) => rgb(h));
/** the planning strip lifts black to slate, so a black stretch still shows over dark forest */
const STRIP_RGB: RGB[] = [CLASS_RGB[0], CLASS_RGB[1], CLASS_RGB[2], rgb('#565e6c')];
const WHITE: RGB = [1, 1, 1];
const BAD: RGB = rgb('#ff5a4d');
/** the stretch of a run where snow cannons stand */
const ICE: RGB = rgb('#d2f5ff');
const CUT: RGB = rgb('#ff8a3c');
const FILL: RGB = rgb('#4fb4ff');

const ACROSS = 5;
const MAX_SAMPLES = 1400;

/**
 * Things drawn on the mountain while planning: the run being laid, the lift being placed, the
 * ramp being graded, and the marker poles along finished runs.
 */
export interface Overlays {
  group: THREE.Group;
  /** the ribbon of a run being drawn, or of the selected run; null hides it */
  /** `mark`: a stretch of it (first and last sample) to pick out in pale blue: where snow cannons stand or are being placed */
  showRun(plan: RunPlan | null, points?: number[], mark?: { i0: number; i1: number }): void;
  showLift(plan: LiftPlan | null): void;
  showGrade(plan: GradePlan | null): void;
  /** poles along the edges of every finished run */
  setMarkers(runs: Run[], material: THREE.Material): void;
  /** land the village council keeps closed: a dashed line round each piece, and a wash over it while `showParcels(true)` */
  setParcels(list: { x: number; z: number; r: number; open: boolean }[]): void;
  /** the wash over closed land: on while something is being planned or the council's window is open */
  showParcels(full: boolean): void;
  /** keep the control-point markers readable at any zoom */
  update(camera: THREE.Camera): void;
}

export function createOverlays(world: World): Overlays {
  const group = new THREE.Group();

  // Unlit, see-through, and brightened against the exposure so it reads the same at noon and at night.
  const flat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  // (alpha must be given explicitly: a bare vec3 here ends up fully transparent)
  flat.colorNode = vec4((attribute('tint', 'vec3') as N).mul(U.overlayGain), 1);
  flat.opacityNode = float(0.8);
  flat.fog = false;

  // ── ribbon, reused for runs and ramps ──
  const ribbonPos = new Float32Array(MAX_SAMPLES * ACROSS * 3);
  const ribbonCol = new Float32Array(MAX_SAMPLES * ACROSS * 3);
  const ribbonIdx = new Uint32Array((MAX_SAMPLES - 1) * (ACROSS - 1) * 6);
  {
    let q = 0;
    for (let i = 0; i < MAX_SAMPLES - 1; i++) {
      for (let l = 0; l < ACROSS - 1; l++) {
        const a = i * ACROSS + l;
        const b = a + 1;
        const c = a + ACROSS;
        const d = c + 1;
        ribbonIdx[q++] = a; ribbonIdx[q++] = c; ribbonIdx[q++] = b;
        ribbonIdx[q++] = b; ribbonIdx[q++] = c; ribbonIdx[q++] = d;
      }
    }
  }
  const ribbonGeo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(ribbonPos, 3);
  const colAttr = new THREE.BufferAttribute(ribbonCol, 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  colAttr.setUsage(THREE.DynamicDrawUsage);
  ribbonGeo.setAttribute('position', posAttr);
  ribbonGeo.setAttribute('tint', colAttr);
  ribbonGeo.setIndex(new THREE.BufferAttribute(ribbonIdx, 1));
  ribbonGeo.setDrawRange(0, 0);
  const ribbon = new THREE.Mesh(ribbonGeo, flat);
  ribbon.frustumCulled = false;
  ribbon.visible = false;
  ribbon.renderOrder = 5;
  group.add(ribbon);

  /** which preview is using the strip, so hiding one never blanks another */
  let owner: 'run' | 'lift' | 'grade' | null = null;
  const release = (who: 'run' | 'lift' | 'grade') => {
    if (owner !== who) return;
    owner = null;
    ribbon.visible = false;
  };

  /** Drape a strip over the ground along a centre line. `colour` gives each sample's tint. */
  const drape = (who: 'run' | 'lift' | 'grade', count: number, at: (i: number, out: { x: number; z: number; tx: number; tz: number }) => void, halfWidth: number, colour: (i: number, x: number, z: number, y: number) => RGB) => {
    const n = Math.min(count, MAX_SAMPLES);
    const o = { x: 0, z: 0, tx: 0, tz: 1 };
    for (let i = 0; i < n; i++) {
      at(i, o);
      for (let l = 0; l < ACROSS; l++) {
        const s = (l / (ACROSS - 1) - 0.5) * 2 * halfWidth;
        const x = o.x - o.tz * s;
        const z = o.z + o.tx * s;
        const y = world.heightAt(x, z);
        const k = (i * ACROSS + l) * 3;
        ribbonPos[k] = x;
        ribbonPos[k + 1] = y + 1.4;
        ribbonPos[k + 2] = z;
        const c = colour(i, x, z, y);
        // a pale rim down both sides keeps the strip readable over dark forest and over snow
        const rim = l === 0 || l === ACROSS - 1 ? 0.82 : 0;
        ribbonCol[k] = c[0] + (1 - c[0]) * rim;
        ribbonCol[k + 1] = c[1] + (1 - c[1]) * rim;
        ribbonCol[k + 2] = c[2] + (1 - c[2]) * rim;
      }
    }
    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
    ribbonGeo.setDrawRange(0, Math.max(0, n - 1) * (ACROSS - 1) * 6);
    ribbon.visible = n > 1;
    owner = who;
  };

  // ── control points ──
  const MAX_POINTS = 96;
  const dotGeo = new THREE.CylinderGeometry(1, 1, 0.5, 14);
  dotGeo.setAttribute('tint', new THREE.BufferAttribute(new Float32Array(dotGeo.getAttribute('position').count * 3).fill(1), 3));
  const dotMat = flat.clone();
  dotMat.colorNode = vec4((attribute('tint', 'vec3') as N).mul(U.overlayGain).mul(1.25), 1);
  dotMat.opacityNode = float(0.95);
  const dots = new THREE.InstancedMesh(dotGeo, dotMat, MAX_POINTS);
  dots.count = 0;
  dots.frustumCulled = false;
  dots.renderOrder = 6;
  group.add(dots);
  const dotAt: number[] = [];

  // ── lift ghost: rebuilt whenever it changes ──
  let ghost: THREE.Mesh | null = null;
  /** where the camera was last frame: previews are drawn thicker from far away so they stay readable */
  const eye = new THREE.Vector3(0, 1e5, 0);
  const ghostMat = flat.clone();
  ghostMat.colorNode = vec4((attribute('aColor', 'vec3') as N).mul(U.overlayGain), 1);
  ghostMat.opacityNode = float(0.78);

  // ── marker poles ──
  let markers: THREE.Mesh | null = null;
  // ── closed land ──
  let fences: THREE.Mesh | null = null;
  const fenceMat = flat.clone();
  fenceMat.colorNode = vec4((attribute('tint', 'vec3') as N).mul(U.overlayGain), 1);
  fenceMat.opacityNode = float(0.72);
  let plots: THREE.Mesh | null = null;
  let plotsShown = false;
  const plotMat = flat.clone();
  plotMat.colorNode = vec4((attribute('tint', 'vec3') as N).mul(U.overlayGain), 1);
  plotMat.opacityNode = float(0.16);

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();

  return {
    group,
    showParcels(full) {
      plotsShown = full;
      if (plots) plots.visible = full;
    },
    setParcels(list) {
      for (const m of [fences, plots]) {
        if (!m) continue;
        group.remove(m);
        m.geometry.dispose();
      }
      fences = null;
      plots = null;
      const pos: number[] = [];
      const col: number[] = [];
      const idx: number[] = [];
      const half = world.size / 2 - 4;
      // the wash: the ground's own cells inside each piece, so it lies on the terrain exactly
      const fill: number[] = [];
      const edge = world.size / 2;
      for (const pc of list) {
        if (pc.open) continue;
        const i0 = Math.max(0, Math.floor((pc.x - pc.r + edge) / CELL));
        const i1 = Math.min(Math.round(world.size / CELL) - 1, Math.ceil((pc.x + pc.r + edge) / CELL));
        const j0 = Math.max(0, Math.floor((pc.z - pc.r + edge) / CELL));
        const j1 = Math.min(Math.round(world.size / CELL) - 1, Math.ceil((pc.z + pc.r + edge) / CELL));
        for (let j = j0; j < j1; j++) {
          for (let i = i0; i < i1; i++) {
            const x0 = i * CELL - edge;
            const z0 = j * CELL - edge;
            if (Math.hypot(x0 + CELL / 2 - pc.x, z0 + CELL / 2 - pc.z) > pc.r) continue;
            const x1 = x0 + CELL;
            const z1 = z0 + CELL;
            const a = world.heightAt(x0, z0) + 0.9;
            const b = world.heightAt(x1, z0) + 0.9;
            const c = world.heightAt(x0, z1) + 0.9;
            const d = world.heightAt(x1, z1) + 0.9;
            fill.push(x0, a, z0, x0, c, z1, x1, b, z0, x1, b, z0, x0, c, z1, x1, d, z1);
          }
        }
      }
      if (fill.length) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(fill), 3));
        const tint = new Float32Array(fill.length);
        for (let k = 0; k < tint.length; k += 3) {
          tint[k] = 1;
          tint[k + 1] = 0.7;
          tint[k + 2] = 0.3;
        }
        g.setAttribute('tint', new THREE.BufferAttribute(tint, 3));
        plots = new THREE.Mesh(g, plotMat);
        plots.frustumCulled = false;
        plots.renderOrder = 3;
        plots.visible = plotsShown;
        group.add(plots);
      }
      for (const pc of list) {
        if (pc.open) continue;
        // dashes of about 14 m with gaps of 9, a band 6 m wide lying on the ground
        const n = Math.max(24, Math.round((2 * Math.PI * pc.r) / 23));
        for (let k = 0; k < n; k++) {
          const a0 = (k / n) * Math.PI * 2;
          const a1 = ((k + 0.6) / n) * Math.PI * 2;
          const base = pos.length / 3;
          const STEPS = 4;
          for (let q = 0; q <= STEPS; q++) {
            const a = a0 + ((a1 - a0) * q) / STEPS;
            for (const rr of [pc.r - 3, pc.r + 3]) {
              const x = Math.max(-half, Math.min(half, pc.x + Math.cos(a) * rr));
              const z = Math.max(-half, Math.min(half, pc.z + Math.sin(a) * rr));
              pos.push(x, world.heightAt(x, z) + 1.5, z);
              col.push(1, 0.78, 0.36);
            }
          }
          for (let q = 0; q < STEPS; q++) {
            const o = base + q * 2;
            idx.push(o, o + 2, o + 1, o + 1, o + 2, o + 3);
          }
        }
      }
      if (!idx.length) return;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
      geo.setAttribute('tint', new THREE.BufferAttribute(new Float32Array(col), 3));
      geo.setIndex(idx);
      fences = new THREE.Mesh(geo, fenceMat);
      fences.frustumCulled = false;
      fences.renderOrder = 4;
      group.add(fences);
    },
    showRun(plan, points, mark) {
      dotAt.length = 0;
      const pts = points ?? plan?.points ?? [];
      for (let i = 0; i < pts.length && dotAt.length < MAX_POINTS * 3; i += 2) dotAt.push(pts[i], world.heightAt(pts[i], pts[i + 1]) + 1.2, pts[i + 1]);
      dots.count = dotAt.length / 3;
      if (!plan || plan.count < 2) {
        release('run');
        return;
      }
      const bad = plan.issues.length > 0;
      drape(
        'run',
        plan.count,
        (i, o) => {
          const a = Math.max(0, i - 1);
          const b = Math.min(plan.count - 1, i + 1);
          const tx = plan.line[b * 3] - plan.line[a * 3];
          const tz = plan.line[b * 3 + 2] - plan.line[a * 3 + 2];
          const tl = Math.hypot(tx, tz) || 1;
          o.x = plan.line[i * 3];
          o.z = plan.line[i * 3 + 2];
          o.tx = tx / tl;
          o.tz = tz / tl;
        },
        // (a trail is a narrow thing: drawn a little wider than it is, to be seen)
        plan.trail ? 3.6 : plan.width / 2,
        // each stretch in the colour of its own steepness, so the hard pitch shows where it is
        (i) => (bad ? BAD : mark && i >= mark.i0 && i <= mark.i1 ? ICE : STRIP_RGB[(plan.track ? trackClass : plan.trail ? trailClass : gradeClass)((plan.steep[Math.max(0, i - 1)] + plan.steep[i] + plan.steep[Math.min(plan.count - 1, i + 1)]) / 3)]),
      );
    },
    showLift(plan) {
      if (ghost) {
        group.remove(ghost);
        ghost.geometry.dispose();
        ghost = null;
      }
      if (!plan || plan.length < 1) {
        release('lift');
        return;
      }
      const t = LIFT_TYPES[plan.type];
      const col: RGB = plan.issues.length ? BAD : WHITE;
      const b = new MeshBuilder();
      const st = plan.stations;
      // the corridor that is kept clear of trees under the line, in the lift's own colour
      const tint = rgb(t.accent);
      const lane: RGB = plan.issues.length ? BAD : [tint[0] * 0.65 + 0.35, tint[1] * 0.65 + 0.35, tint[2] * 0.65 + 0.35];
      // walk the stretches of the line at an even pace
      const cum: number[] = [0];
      for (let i = 0; i < st.length - 1; i++) cum.push(cum[i] + Math.hypot(st[i + 1].x - st[i].x, st[i + 1].z - st[i].z));
      const len = cum[cum.length - 1] || 1;
      const laneCount = Math.max(2, Math.min(MAX_SAMPLES, Math.ceil(len / 8) + 1));
      drape(
        'lift',
        laneCount,
        (i, o) => {
          const d = (i / (laneCount - 1)) * len;
          let s = 0;
          while (s < st.length - 2 && d > cum[s + 1]) s++;
          const f = (d - cum[s]) / Math.max(1e-6, cum[s + 1] - cum[s]);
          o.x = st[s].x + (st[s + 1].x - st[s].x) * f;
          o.z = st[s].z + (st[s + 1].z - st[s].z) * f;
          o.tx = st[s].outx;
          o.tz = st[s].outz;
        },
        t.corridor,
        () => lane,
      );
      // as thick as it needs to be to show from where the camera is
      const far = eye.distanceTo(new THREE.Vector3((st[0].x + st[st.length - 1].x) / 2, st[0].y, (st[0].z + st[st.length - 1].z) / 2));
      const thick = Math.min(9, Math.max(1.1, far * 0.0032));
      const pts: [number, number, number][] = [];
      let tw = 0;
      for (let s = 0; s < st.length; s++) {
        pts.push([st[s].x, st[s].y + t.cableHeight, st[s].z]);
        for (let k = 0; s < st.length - 1 && k < (plan.spans[s] ?? 0); k++, tw++) pts.push([plan.towers[tw].x, plan.towers[tw].y + plan.towers[tw].height, plan.towers[tw].z]);
      }
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const c = pts[i + 1];
        const sag = cableSag(Math.hypot(c[0] - a[0], c[2] - a[2]));
        const mid: [number, number, number] = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2 - sag, (a[2] + c[2]) / 2];
        b.beam(a, mid, thick, col);
        b.beam(mid, c, thick, col);
      }
      for (const o of plan.towers) b.beam([o.x, o.y, o.z], [o.x, o.y + o.height, o.z], thick * 1.3, col);
      // station footprints: the ground each one will level
      st.forEach((e, i) => {
        const where = i === 0 ? 'base' : i === st.length - 1 ? 'top' : 'mid';
        const pad = stationPad(plan.type, where);
        const cx = i === 0 ? e.x - e.outx * pad.back : e.x + e.inx * pad.back;
        const cz = i === 0 ? e.z - e.outz * pad.back : e.z + e.inz * pad.back;
        b.push(new THREE.Matrix4().makeTranslation(cx, e.y, cz));
        b.cylinder(0, 0, 0.4, 1.6, pad.rIn, pad.rIn, 20, col, true);
        b.pop();
        b.beam([e.x, e.y, e.z], [e.x, e.y + t.cableHeight, e.z], thick, col);
      });
      ghost = new THREE.Mesh(b.build(), ghostMat);
      ghost.frustumCulled = false;
      ghost.renderOrder = 6;
      group.add(ghost);
    },
    showGrade(plan) {
      dotAt.length = 0;
      if (!plan) {
        release('grade');
        dots.count = 0;
        return;
      }
      const ha = world.heightAt(plan.a.x, plan.a.z);
      const hb = world.heightAt(plan.b.x, plan.b.z);
      dotAt.push(plan.a.x, ha + 1.2, plan.a.z, plan.b.x, hb + 1.2, plan.b.z);
      dots.count = 2;
      const count = Math.max(2, Math.min(MAX_SAMPLES, Math.ceil(plan.length / 6) + 1));
      const tx = (plan.b.x - plan.a.x) / (plan.length || 1);
      const tz = (plan.b.z - plan.a.z) / (plan.length || 1);
      const bad = plan.issues.length > 0;
      drape(
        'grade',
        count,
        (i, o) => {
          const f = i / (count - 1);
          o.x = plan.a.x + (plan.b.x - plan.a.x) * f;
          o.z = plan.a.z + (plan.b.z - plan.a.z) * f;
          o.tx = tx;
          o.tz = tz;
        },
        plan.halfWidth,
        // orange where earth is cut away, blue where it is filled in
        (i, _x, _z, y) => {
          if (bad) return BAD;
          const d = ha + ((hb - ha) * i) / (count - 1) - y;
          const k = Math.min(1, Math.abs(d) / 4);
          const to = d < 0 ? CUT : FILL;
          return [1 + (to[0] - 1) * k, 1 + (to[1] - 1) * k, 1 + (to[2] - 1) * k];
        },
      );
    },
    setMarkers(runs, material) {
      if (markers) {
        group.remove(markers);
        markers.geometry.dispose();
        markers = null;
      }
      if (!runs.length) return;
      const b = new MeshBuilder();
      const cap = rgb('#f08a3c');
      for (const r of runs) {
        const col = r.cls === 3 ? rgb('#30343b') : CLASS_RGB[r.cls];
        const every = 6; // samples: a pole about every 36 m
        for (let i = 2; i < r.count - 1; i += every) {
          const a = Math.max(0, i - 1);
          const c = Math.min(r.count - 1, i + 1);
          let tx = r.line[c * 3] - r.line[a * 3];
          let tz = r.line[c * 3 + 2] - r.line[a * 3 + 2];
          const tl = Math.hypot(tx, tz) || 1;
          tx /= tl;
          tz /= tl;
          for (const side of [-1, 1]) {
            const x = r.line[i * 3] - tz * side * (r.width / 2 - 1);
            const z = r.line[i * 3 + 2] + tx * side * (r.width / 2 - 1);
            const y = world.heightAt(x, z);
            b.box([x - 0.13, y - 0.4, z - 0.13], [x + 0.13, y + 2.5, z + 0.13], col);
            // skier's right carries an orange top, as on a real piste
            b.box([x - 0.16, y + 2.5, z - 0.16], [x + 0.16, y + 3.1, z + 0.16], side > 0 ? cap : col);
          }
        }
        // a board at the top of the run in its colour
        const x = r.line[0];
        const z = r.line[2];
        const tx = r.line[3] - r.line[0];
        const tz = r.line[5] - r.line[2];
        const tl = Math.hypot(tx, tz) || 1;
        const sx = x - (tz / tl) * (r.width / 2 + 2);
        const sz = z + (tx / tl) * (r.width / 2 + 2);
        const y = world.heightAt(sx, sz);
        b.push(new THREE.Matrix4().makeTranslation(sx, y, sz).multiply(new THREE.Matrix4().makeRotationY(Math.atan2(tx, tz))));
        for (const o of [-1.2, 1.2]) b.box([o - 0.1, -0.5, -0.1], [o + 0.1, 3.4, 0.1], rgb('#6b5a48'));
        b.box([-1.6, 2.2, -0.08], [1.6, 3.5, 0.08], col);
        b.box([-1.3, 2.5, -0.1], [1.3, 3.2, 0.1], rgb('#f4f1ea'));
        b.pop();
      }
      markers = new THREE.Mesh(b.build(), material);
      markers.castShadow = true;
      markers.receiveShadow = true;
      markers.frustumCulled = false;
      group.add(markers);
    },
    update(camera) {
      eye.copy(camera.position);
      if (!dots.count) return;
      q.identity();
      for (let i = 0; i < dots.count; i++) {
        p.set(dotAt[i * 3], dotAt[i * 3 + 1], dotAt[i * 3 + 2]);
        const r = Math.min(34, Math.max(1.8, camera.position.distanceTo(p) * 0.014));
        s.set(r, 1, r);
        dots.setMatrixAt(i, m.compose(p, q, s));
      }
      dots.instanceMatrix.needsUpdate = true;
    },
  };
}
