import * as THREE from 'three/webgpu';
import { tune } from './tune';
import { Fn, attribute, cameraPosition, float, fwidth, mix, positionLocal, smoothstep, uniform, uv, varying, vec2, vec3 } from 'three/tsl';
import { World } from '../gen/terrain';
import { N, U } from './shared';

/**
 * What passes over the snow leaves its mark in it: two grooves behind skis, one behind a snowboard,
 * steps behind boots and hooves. A mark is a dent and no paint: the wall towards the sun lies in shade, the one
 * across from it and the snow pushed up beside it catch more light, and from afar the two make up for
 * each other. New snow fills it, the wind does so slowly, and the snowcats wipe a run clean.
 */

/** So much new snow, m, fills a mark. */
const FILLED = 0.1;

/** A mark multiplies the light of the snow it lies in: `light` is 1 where nothing is changed, less in shade, more where the sun catches it. */
const marking = (offset: number, light: () => N): THREE.MeshBasicNodeMaterial => {
  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.DstColorFactor,
    blendDst: THREE.SrcColorFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
    polygonOffset: true,
    polygonOffsetFactor: offset,
    polygonOffsetUnits: offset,
  });
  // (what is there times this, twice: a half leaves it as it is)
  mat.colorNode = Fn(() => light().mul(0.5))();
  mat.fog = false;
  return mat;
};
/** What a shade takes from the snow: a little less of the blue, which comes from the sky. */
const shade = (dark: N): N => vec3(1).sub(vec3(1, 0.93, 0.8).mul(dark));

/** the attributes of the squares below; sent in every frame only for a measurement with the saving off */
const ever: THREE.InstancedBufferAttribute[] = [];
let everSent = false;

/**
 * The whole of an attribute is to be sent. Said as a piece that is all of it: pieces named later, before the
 * card has taken this one (a frame in which the marks are not drawn), then add to it and do not replace it.
 */
const all = (a: THREE.InstancedBufferAttribute): void => {
  a.clearUpdateRanges();
  a.addUpdateRange(0, a.array.length);
};

/** An instanced copy of a square on the ground, with attributes of its own for each. */
function squares(count: number, attrs: Record<string, number>, along = 1): { g: THREE.InstancedBufferGeometry; own: Record<string, THREE.InstancedBufferAttribute> } {
  const quad = new THREE.PlaneGeometry(1, 1, 1, along).rotateX(-Math.PI / 2);
  const g = new THREE.InstancedBufferGeometry();
  g.index = quad.index;
  for (const k of ['position', 'normal', 'uv']) g.setAttribute(k, quad.getAttribute(k));
  const own: Record<string, THREE.InstancedBufferAttribute> = {};
  for (const [name, size] of Object.entries(attrs)) {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(count * size).fill(name === 'aAt' ? -1e6 : 0), size);
    // (marked as ever-changing, an attribute is sent whole in every pass that draws it; these say themselves when and what)
    ever.push(a);
    g.setAttribute(name, a);
    own[name] = a;
  }
  g.instanceCount = count;
  return { g, own };
}

export interface Prints {
  mesh: THREE.Mesh;
  /** snow fallen since the start, m */
  fallen: N;
  lay(world: World, x: number, z: number, yaw: number): void;
  send(): void;
}

/** Steps in the snow, a pair to a mark: `wide` and `long` the ground a pair covers, m, `slim` how narrow a foot is, `foot` its half length. */
export function createPrints(o: { max: number; wide: number; long: number; slim: number; foot: number; dark: number }): Prints {
  // where, and how much snow had fallen by then; which way (sine and cosine) and how the ground leans along and across it
  const { g, own } = squares(o.max, { aAt: 4, aWay: 4 });
  const at = own.aAt;
  const way = own.aWay;
  const fallen: N = uniform(0);
  const A: N = attribute('aAt', 'vec4');
  const W: N = attribute('aWay', 'vec4');
  const hoofs = (): N => {
    const p: N = uv();
    const hole = (x: number, y: number): N => {
      const d: N = p.sub(vec2(x, y)).mul(vec2(o.wide * o.slim, o.long)).length();
      return smoothstep(o.foot, o.foot * 0.43, d);
    };
    const deep: N = float(1).sub(smoothstep(0, FILLED, fallen.sub(A.w)));
    return hole(0.3, 0.27).add(hole(0.7, 0.75)).clamp(0, 1).mul(deep).mul(o.dark);
  };
  const mat = marking(-4, () => shade(hoofs()));
  mat.positionNode = Fn(() => {
    const x: N = positionLocal.x.mul(o.wide);
    const z: N = positionLocal.z.mul(o.long);
    return A.xyz.add(vec3(z.mul(W.x).add(x.mul(W.y)), z.mul(W.z).add(x.mul(W.w)).add(0.05), z.mul(W.y).sub(x.mul(W.x))));
  })();
  const mesh = new THREE.Mesh(g, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  let next = 0;
  // the first mark not yet sent, and how many since
  let first = 0;
  let fresh = 0;
  return {
    mesh,
    fallen,
    lay(world, x, z, yaw) {
      const s = Math.sin(yaw);
      const c = Math.cos(yaw);
      at.setXYZW(next, x, world.heightAt(x, z), z, fallen.value as number);
      way.setXYZW(next, s, c, (world.heightAt(x + s, z + c) - world.heightAt(x - s, z - c)) / 2, (world.heightAt(x + c, z - s) - world.heightAt(x - c, z + s)) / 2);
      if (!fresh) first = next;
      next = (next + 1) % o.max;
      fresh++;
    },
    send() {
      if (!fresh) return;
      for (const a of [at, way]) {
        // (a few new marks are sent as themselves, not with the thousands that lie already)
        if (tune.stillBuffers && fresh < o.max / 3) {
          a.addUpdateRange(first * 4, Math.min(fresh, o.max - first) * 4);
          if (first + fresh > o.max) a.addUpdateRange(0, (first + fresh - o.max) * 4);
        } else all(a);
        if (a.updateRanges.length > 48) all(a);
        a.needsUpdate = true;
      }
      fresh = 0;
    },
  };
}

/** Whoever leaves a mark, and what they have on their feet. */
export type Feet = 'skis' | 'board' | 'boots';
/** The snow someone stands on: how deep a mark is, 0 none .. 1, and the run it lies on (−1 off the runs). */
export interface Under {
  deep: number;
  run: number;
}

/** Pieces of track kept, m a piece is long, and the longest step between two pictures that still makes one track. */
const MAX = 36000;
const PIECE = 3;
const LEAP = 16;
/** Within this distance of the eye, m, everybody leaves a track; further off one in `FEW`, so that every slope has some. */
const ALL = 260;
const FEW = 5;
/** Half of what a piece is wide, m. */
const HALF = 0.36;
/** Tracks are too fine to be seen from further off than this, m. */
const SEEN = 620;

interface Line {
  /** the piece being drawn: its place in the ring and its number; −1 while there is none */
  slot: number;
  serial: number;
  x: number;
  z: number;
  yaw: number;
  /** where the last step was put */
  sx: number;
  sz: number;
  run: number;
  kind: Feet;
  /** how deep the last piece was drawn */
  deep: number;
}

export interface Tracks {
  group: THREE.Group;
  /** someone at x, z going the way of `yaw`; `under` is asked only when a new piece begins; `d2` how far from the eye, squared */
  pass(who: { id: number }, x: number, z: number, yaw: number, feet: Feet, d2: number, under: () => Under): void;
  /** they are on a lift, indoors, or off again somewhere else: the track ends */
  lift(who: object): void;
  /** every frame: `falling` metres of new snow, `hours` gone by, whether snow lies at all */
  update(falling: number, hours: number, winter: boolean): void;
  /** a run was groomed, this share of it, or has no snow any more */
  wipe(run: number, share: number): void;
  /** the ground was changed within these bounds, m */
  forget(x0: number, z0: number, x1: number, z1: number): void;
  /** for the checks: pieces that can be seen, the longest of them, and the widest gap between one and the next of a track */
  look(): { pieces: number; steps: number; longest: number; gap: number; runs: Map<number, number> };
}

export function createTracks(world: World): Tracks {
  const group = new THREE.Group();
  // both ends of a piece, with the snow fallen by then and its number; the way it runs and how the
  // ground leans across it at each end; and how deep it is at both, and whether a board made it
  const { g, own } = squares(MAX, { aAt: 4, aTo: 4, aEnds: 4, aMade: 3 }, 3);
  const { aAt, aTo, aEnds, aMade } = own;
  const runs = new Int32Array(MAX).fill(-1);
  const fallen: N = uniform(0);
  const head: N = uniform(0);
  const A: N = attribute('aAt', 'vec4');
  const B: N = attribute('aTo', 'vec4');
  const E: N = attribute('aEnds', 'vec4');
  const M: N = attribute('aMade', 'vec3');
  const end: N = positionLocal.z.add(0.5);
  const angle: N = mix(E.x, E.y, end);
  const rx: N = angle.cos();
  const rz: N = angle.sin().negate();
  // (a curve through both ends, the way they went at each: no corner where two pieces meet)
  const chord: N = B.xyz.sub(A.xyz).length();
  const t2: N = end.mul(end);
  const t3: N = t2.mul(end);
  const flat = (a: N): N => vec3(a.sin(), 0, a.cos()).mul(chord);
  const bow: N = flat(E.x).mul(t3.sub(t2.mul(2)).add(end)).add(flat(E.y).mul(t3.sub(t2)));
  const s: N = t2.mul(3).sub(t3.mul(2));
  const place: N = vec3(mix(A.x, B.x, s).add(bow.x), mix(A.y, B.y, end), mix(A.z, B.z, s).add(bow.z));
  // which side of a groove the light falls on
  const lit: N = varying(U.lightDir.x.mul(rx).add(U.lightDir.z.mul(rz)));
  // filled by new snow, and the oldest going out before their place is taken; and fading into the distance
  const left: N = varying(
    float(1).sub(smoothstep(0, FILLED, fallen.sub(A.w)))
      .mul(smoothstep(MAX, MAX * 0.85, head.sub(B.w)))
      .mul(float(1).sub(smoothstep(SEEN * 0.2, SEEN * 0.95, place.sub(cameraPosition).length()))),
  );
  const boarded: N = varying(M.z);
  const deep: N = varying(mix(M.x, M.y, end));
  const ground: N = varying(place.xz);
  // in a turn the tail slides out and scrapes the snow aside: the sharper, the more
  const scraped: N = varying(E.y.sub(E.x).abs().div(chord.max(0.5)).mul(7).clamp(0, 1).mul(M.z.mul(0.4).add(0.6)));
  const slow: N = varying(ground.x.mul(0.83).add(ground.y.mul(0.37)).sin().mul(ground.y.mul(0.71).sub(ground.x.mul(0.29)).sin()));
  const mat = marking(-3, () => {
    const px: N = fwidth(uv().x).mul(HALF * 2);
    // (the edge of a groove crumbles, and it is not equally deep all along)
    const near: N = smoothstep(0.09, 0.02, px);
    const gx: N = ground.x;
    const gz: N = ground.y;
    const crumb: N = gx.mul(11.3).add(gz.mul(4.1)).sin().mul(gz.mul(12.7).sub(gx.mul(5.3)).sin());
    const u: N = uv().x.sub(0.5).mul(HALF * 2).add(crumb.mul(near).mul(0.012));
    const sun: N = lit.mul(float(1).sub(U.overcast.mul(0.8)));
    // what a groove takes from the light, and gives to it
    const groove = (at: number, w: number): N => {
      // (never thinner than a pixel: fainter instead)
      const wide: N = px.mul(0.9).max(w);
      const d: N = u.sub(at).div(wide);
      const hole: N = float(1).sub(smoothstep(0.45, 1.1, d.abs()));
      const rim: N = smoothstep(0.8, 1.35, d.abs()).mul(float(1).sub(smoothstep(1.35, 2.3, d.abs())));
      const wall: N = d.clamp(-1, 1).mul(sun);
      return hole.mul(wall.mul(0.6).add(0.2)).sub(rim.mul(wall.mul(0.13).add(0.035))).mul(float(w).div(wide));
    };
    const skis: N = groove(-0.17, 0.07).add(groove(0.17, 0.07));
    const board: N = groove(0, 0.12);
    const band: N = float(1).sub(smoothstep(0.08, 0.35, u.abs())).mul(scraped).mul(crumb.mul(near).mul(0.05).add(0.05).add(u.mul(sun).mul(0.3)));
    return shade(mix(skis, board, boarded).add(band).mul(slow.mul(0.25).add(0.85)).mul(deep).mul(left).clamp(-0.25, 0.7));
  });
  mat.positionNode = Fn(() => {
    const p: N = place;
    const off: N = positionLocal.x.mul(HALF * 2);
    const far: N = p.sub(cameraPosition).length();
    // (what cannot be seen folds away to nothing)
    const there: N = far.lessThan(SEEN).and(fallen.sub(A.w).lessThan(FILLED)).select(float(1), float(0));
    return p.add(vec3(rx.mul(off), off.mul(mix(E.z, E.w, end)).add(0.05).add(far.mul(0.0008)), rz.mul(off)).mul(there)).mul(there).add(vec3(0, -1e5, 0).mul(float(1).sub(there)));
  })();
  const mesh = new THREE.Mesh(g, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  group.add(mesh);
  const steps = createPrints({ max: 6000, wide: 0.7, long: 1.7, slim: 1.75, foot: 0.24, dark: 0.36 });
  group.add(steps.mesh);
  // how trodden each two metres of ground are: a beaten way is not printed over and over
  const trodden = new Map<number, number>();
  let troddenAt = 0;
  // and how many tracks each metre and a half has: where many ran before, one more shows less
  const cut = new Map<number, number>();

  const lines = new WeakMap<object, Line>();
  let next = 0;
  let made = 0;
  let whole = false;
  // the oldest piece written to since the last picture
  let from = -1;
  const touch = (slot: number): void => {
    const back = (next - slot + MAX) % MAX;
    if (from < 0 || back > (next - from + MAX) % MAX) from = slot;
  };
  const lean = (x: number, z: number, yaw: number): number => {
    const c = Math.cos(yaw) * 0.6;
    const s = Math.sin(yaw) * 0.6;
    return (world.heightAt(x + c, z - s) - world.heightAt(x - c, z + s)) / 1.2;
  };
  const begin = (l: Line, u: Under): void => {
    const y = world.heightAt(l.x, l.z);
    const k = lean(l.x, l.z, l.yaw);
    if (made % (MAX / 2) === 0) cut.clear();
    const cell = Math.floor(l.x / 1.5) * 65536 + Math.floor(l.z / 1.5);
    const before = cut.get(cell) ?? 0;
    cut.set(cell, before + 1);
    const deep = u.deep * Math.max(0.03, 0.6 ** before);
    // (from one piece to the next by degrees)
    const was = l.deep;
    l.deep = (was + deep) / 2;
    l.slot = next;
    l.serial = ++made;
    l.run = u.run;
    next = (next + 1) % MAX;
    aAt.setXYZW(l.slot, l.x, y, l.z, fallen.value as number);
    aTo.setXYZW(l.slot, l.x, y, l.z, l.serial);
    aEnds.setXYZW(l.slot, l.yaw, l.yaw, k, k);
    aMade.setXYZ(l.slot, was, l.deep, l.kind === 'board' ? 1 : 0);
    runs[l.slot] = u.run;
    touch(l.slot);
  };
  /** The track ends here, and runs out instead of being cut off. */
  const close = (l: Line): void => {
    if (l.slot >= 0 && aTo.getW(l.slot) === l.serial) {
      aMade.setY(l.slot, 0);
      touch(l.slot);
    }
    l.slot = -1;
  };
  const drop = (slot: number): void => {
    aAt.setW(slot, -1e6);
    runs[slot] = -1;
    whole = true;
  };
  const alive = (i: number): boolean => aTo.getW(i) > 0 && (fallen.value as number) - aAt.getW(i) < FILLED;

  return {
    group,
    pass(who, x, z, yaw, feet, d2, under) {
      let l = lines.get(who);
      if (feet === 'boots') {
        if (l) close(l);
        if (d2 > ALL * ALL) return;
        if (!l) lines.set(who, (l = { slot: -1, serial: 0, x, z, yaw, sx: x, sz: z, run: -1, kind: feet, deep: 0 }));
        const gone = Math.hypot(x - l.sx, z - l.sz);
        if (gone < 1.7) return;
        l.sx = x;
        l.sz = z;
        if (gone > LEAP) return;
        const cell = Math.floor(x / 2) * 65536 + Math.floor(z / 2);
        const n = trodden.get(cell) ?? 0;
        if (n > 4 || under().deep <= 0) return;
        trodden.set(cell, n + 1);
        steps.lay(world, x - Math.sin(yaw) * 0.85, z - Math.cos(yaw) * 0.85, yaw);
        return;
      }
      if (!l) lines.set(who, (l = { slot: -1, serial: 0, x, z, yaw, sx: x, sz: z, run: -1, kind: feet, deep: 0 }));
      // (its place in the ring was taken by a newer one meanwhile)
      if (l.slot >= 0 && aTo.getW(l.slot) !== l.serial) l.slot = -1;
      const gone = Math.hypot(x - l.x, z - l.z);
      if (l.slot < 0 || gone > LEAP || l.kind !== feet) {
        close(l);
        if (d2 > ALL * ALL && who.id % FEW) return;
        // (a new track, from here on)
        if (gone < 2 && l.kind === feet && l.serial < 0) return;
        l.x = x;
        l.z = z;
        l.yaw = yaw;
        l.kind = feet;
        l.deep = 0;
        const u = under();
        // nothing to mark here: looked at again a few metres on
        l.serial = -1;
        if (u.deep > 0) begin(l, u);
        return;
      }
      if (gone < 0.06) return;
      // the piece reaches as far as they have come
      let turned = yaw - l.yaw;
      turned -= Math.round(turned / (Math.PI * 2)) * Math.PI * 2;
      const now = l.yaw + turned;
      aTo.setXYZ(l.slot, x, world.heightAt(x, z), z);
      aEnds.setY(l.slot, now);
      aEnds.setW(l.slot, lean(x, z, now));
      touch(l.slot);
      if (gone < PIECE) return;
      l.x = x;
      l.z = z;
      l.yaw = now;
      const u = under();
      if (u.deep > 0) begin(l, u);
      else {
        close(l);
        l.serial = -1;
      }
    },
    lift(who) {
      const l = lines.get(who);
      if (l) close(l);
    },
    update(falling, hours, winter) {
      // (and the wind: in two days without snow a track is gone)
      fallen.value += falling + Math.max(0, hours) * 0.002;
      steps.fallen.value = fallen.value;
      if ((fallen.value as number) - troddenAt > FILLED / 2) {
        troddenAt = fallen.value as number;
        trodden.clear();
        cut.clear();
      }
      group.visible = winter;
      head.value = made;
      g.instanceCount = Math.min(MAX, Math.max(1, made));
      if (everSent === tune.stillBuffers) {
        everSent = !tune.stillBuffers;
        for (const a of ever) a.setUsage(everSent ? THREE.DynamicDrawUsage : THREE.StaticDrawUsage);
      }
      steps.send();
      if (from < 0 && !whole) return;
      const n = (next - from + MAX) % MAX || MAX;
      for (const a of [aAt, aTo, aEnds, aMade]) {
        if (!whole && n < MAX / 3) {
          const k = a.itemSize;
          a.addUpdateRange(from * k, Math.min(n, MAX - from) * k);
          if (from + n > MAX) a.addUpdateRange(0, (from + n - MAX) * k);
        } else all(a);
        if (a.updateRanges.length > 48) all(a);
        a.needsUpdate = true;
      }
      from = -1;
      whole = false;
    },
    wipe(run, share) {
      cut.clear();
      for (let i = 0; i < MAX; i++) if (runs[i] === run && (share >= 0.98 || ((i * 0.6180339887) % 1) < share)) drop(i);
    },
    forget(x0, z0, x1, z1) {
      for (let i = 0; i < MAX; i++) {
        const x = aAt.getX(i);
        const z = aAt.getZ(i);
        if (aTo.getW(i) > 0 && x > x0 && x < x1 && z > z0 && z < z1) drop(i);
      }
    },
    look() {
      let pieces = 0;
      let longest = 0;
      let gap = 0;
      const by = new Map<number, number>();
      for (let i = 0; i < MAX; i++) {
        if (!alive(i)) continue;
        pieces++;
        by.set(runs[i], (by.get(runs[i]) ?? 0) + 1);
        longest = Math.max(longest, Math.hypot(aTo.getX(i) - aAt.getX(i), aTo.getZ(i) - aAt.getZ(i)));
        gap = Math.max(gap, Math.abs(aAt.getY(i) - world.heightAt(aAt.getX(i), aAt.getZ(i))));
      }
      return { pieces, steps: [...trodden.values()].reduce((a, b) => a + b, 0), longest, gap, runs: by };
    },
  };
}
