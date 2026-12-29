import * as THREE from 'three/webgpu';

export type RGB = [number, number, number];

/** sRGB hex -> linear RGB triple */
export function rgb(hex: string): RGB {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
}

export function mixRgb(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

export function scaleRgb(a: RGB, s: number): RGB {
  return [a[0] * s, a[1] * s, a[2] * s];
}

export type V3 = [number, number, number];

/** Surface kinds understood by the prop material: each gets its own pattern and shine. */
export const SURF = {
  /** flat colour */
  plain: 0,
  /** timber boards running horizontally */
  boards: 1,
  /** timber planks running vertically */
  planks: 2,
  plaster: 3,
  /** coursed stone or rough concrete blocks */
  stone: 4,
  /** roof shingles */
  roof: 5,
  /** painted metal: smooth, a little glossy */
  paint: 6,
  /** bare galvanised steel */
  steel: 7,
  glass: 8,
  /** poured concrete */
  concrete: 9,
  /** a warm pool or a sheet of ice: mirrors the sky like glass, and is lit from below after dusk in its own colour */
  water: 10,
} as const;

/**
 * Builds flat-shaded low-poly geometry from loose triangles. Each vertex carries a colour
 * and two free scalars (`aData`): x = snow weight, y = glow/emissive weight.
 * Normals are the face normal, optionally bent toward a "puff" direction for softer shading.
 */
export class MeshBuilder {
  pos: number[] = [];
  nor: number[] = [];
  col: number[] = [];
  data: number[] = [];
  /** per vertex: surface coordinates in metres (u along the face, v up it) and the surface kind */
  surfData: number[] = [];
  /** surface kind given to everything pushed, one of SURF */
  surf: number = SURF.plain;
  /** centre used for puffed normals */
  puffCentre: V3 = [0, 0, 0];
  puff = 0;
  /** when set, overrides the snow weight of everything pushed (2 = seasonal snow volume) */
  forceSnow: number | null = null;
  /** when set, overrides the glow weight of everything pushed */
  forceGlow: number | null = null;
  /** transform applied to everything pushed */
  private m = new THREE.Matrix4();
  private stack: THREE.Matrix4[] = [];
  private v = new THREE.Vector3();

  push(m: THREE.Matrix4): void {
    this.stack.push(this.m.clone());
    this.m.multiply(m);
  }

  pop(): void {
    this.m = this.stack.pop()!;
  }

  private tx(p: V3): V3 {
    this.v.set(p[0], p[1], p[2]).applyMatrix4(this.m);
    return [this.v.x, this.v.y, this.v.z];
  }

  /**
   * Add a triangle. `out` is any vector the face should point along; the winding is fixed to match.
   */
  tri(a0: V3, b0: V3, c0: V3, ca: RGB, cb: RGB, cc: RGB, out: V3 | null, sa = 0, sb = 0, sc = 0, glow = 0): void {
    const a = this.tx(a0);
    let b = this.tx(b0);
    let c = this.tx(c0);
    let colB = cb;
    let colC = cc;
    let snB = sb;
    let snC = sc;
    let nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
    let ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    let nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l;
    ny /= l;
    nz /= l;
    if (out) {
      // `out` is given in local space; rotate it with the current transform
      this.v.set(out[0], out[1], out[2]).transformDirection(this.m);
      if (nx * this.v.x + ny * this.v.y + nz * this.v.z < 0) {
        const t = b;
        b = c;
        c = t;
        colB = cc;
        colC = cb;
        snB = sc;
        snC = sb;
        nx = -nx;
        ny = -ny;
        nz = -nz;
      }
    }
    // surface axes: u runs level along the face, v runs up it (or along z on flat faces)
    let ux = 1;
    let uy = 0;
    let uz = 0;
    let wx = 0;
    let wy = 0;
    let wz = 1;
    if (Math.abs(ny) < 0.92) {
      const hl = Math.hypot(nx, nz) || 1;
      ux = nz / hl;
      uy = 0;
      uz = -nx / hl;
      wx = ny * uz - nz * uy;
      wy = nz * ux - nx * uz;
      wz = nx * uy - ny * ux;
    }
    const verts = [a, b, c];
    const cols = [ca, colB, colC];
    const sn = [sa, snB, snC];
    for (let i = 0; i < 3; i++) {
      const p = verts[i];
      this.pos.push(p[0], p[1], p[2]);
      let vx = nx;
      let vy = ny;
      let vz = nz;
      if (this.puff > 0) {
        let rx = p[0] - this.puffCentre[0];
        let ry = p[1] - this.puffCentre[1];
        let rz = p[2] - this.puffCentre[2];
        const rl = Math.hypot(rx, ry, rz) || 1;
        rx /= rl;
        ry /= rl;
        rz /= rl;
        vx = nx * (1 - this.puff) + rx * this.puff;
        vy = ny * (1 - this.puff) + ry * this.puff;
        vz = nz * (1 - this.puff) + rz * this.puff;
        const vl = Math.hypot(vx, vy, vz) || 1;
        vx /= vl;
        vy /= vl;
        vz /= vl;
      }
      this.nor.push(vx, vy, vz);
      this.col.push(cols[i][0], cols[i][1], cols[i][2]);
      this.data.push(this.forceSnow ?? sn[i], this.forceGlow ?? glow);
      this.surfData.push(p[0] * ux + p[1] * uy + p[2] * uz, p[0] * wx + p[1] * wy + p[2] * wz, this.surf);
    }
  }

  /** A triangle of a rounded surface: with the normal each corner is to be shaded by. The winding follows them. */
  smooth(a: V3, b: V3, c: V3, na: V3, nb: V3, nc: V3, ca: RGB, cb: RGB, cc: RGB, snow = 0, glow = 0): void {
    const at = this.pos.length;
    this.tri(a, b, c, ca, cb, cc, [na[0] + nb[0] + nc[0], na[1] + nb[1] + nc[1], na[2] + nb[2] + nc[2]], snow, snow, snow, glow);
    // (tri may have turned b and c about to face outward)
    const B = this.tx(b);
    const turned = Math.abs(this.pos[at + 3] - B[0]) + Math.abs(this.pos[at + 4] - B[1]) + Math.abs(this.pos[at + 5] - B[2]) > 1e-6;
    (turned ? [na, nc, nb] : [na, nb, nc]).forEach((n, i) => {
      this.v.set(n[0], n[1], n[2]).transformDirection(this.m);
      this.nor[at + i * 3] = this.v.x;
      this.nor[at + i * 3 + 1] = this.v.y;
      this.nor[at + i * 3 + 2] = this.v.z;
    });
  }

  /** Quad a-b-c-d (in order around the face), one colour. */
  quad(a: V3, b: V3, c: V3, d: V3, col: RGB, out: V3 | null, snow = 0, glow = 0): void {
    this.tri(a, b, c, col, col, col, out, snow, snow, snow, glow);
    this.tri(a, c, d, col, col, col, out, snow, snow, snow, glow);
  }

  /**
   * Axis-aligned box from min to max. `top`/`side` colours; optional per-face snow on top.
   */
  box(min: V3, max: V3, side: RGB, top: RGB = side, snowTop = 0, glow = 0): void {
    const [x0, y0, z0] = min;
    const [x1, y1, z1] = max;
    this.quad([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], top, [0, 1, 0], snowTop, glow);
    this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], scaleRgb(side, 0.6), [0, -1, 0], 0, glow);
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], side, [0, 0, 1], 0, glow);
    this.quad([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], side, [0, 0, -1], 0, glow);
    this.quad([x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0], side, [1, 0, 0], 0, glow);
    this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], side, [-1, 0, 0], 0, glow);
  }

  /** Tapered n-gon prism along +y from y0 to y1. */
  cylinder(cx: number, cz: number, y0: number, y1: number, r0: number, r1: number, sides: number, col: RGB, capTop = false, snowTop = 0): void {
    for (let i = 0; i < sides; i++) {
      const a0 = (i / sides) * Math.PI * 2;
      const a1 = ((i + 1) / sides) * Math.PI * 2;
      const am = (a0 + a1) / 2;
      const p0: V3 = [cx + Math.cos(a0) * r0, y0, cz + Math.sin(a0) * r0];
      const p1: V3 = [cx + Math.cos(a1) * r0, y0, cz + Math.sin(a1) * r0];
      const q0: V3 = [cx + Math.cos(a0) * r1, y1, cz + Math.sin(a0) * r1];
      const q1: V3 = [cx + Math.cos(a1) * r1, y1, cz + Math.sin(a1) * r1];
      const out: V3 = [Math.cos(am), 0, Math.sin(am)];
      const shade = 0.82 + 0.18 * Math.cos(am - 0.8);
      this.quad(p0, p1, q1, q0, scaleRgb(col, shade), out);
      if (capTop) this.tri([cx, y1, cz], q0, q1, col, col, col, [0, 1, 0], snowTop, snowTop, snowTop);
    }
  }

  /** Square beam of half-width r between two points. */
  beam(p: V3, q: V3, r: number, col: RGB, snowTop = 0): void {
    const d = new THREE.Vector3(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
    const len = d.length();
    if (len < 1e-5) return;
    d.normalize();
    const up = Math.abs(d.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const u = new THREE.Vector3().crossVectors(up, d).normalize();
    const v = new THREE.Vector3().crossVectors(d, u).normalize();
    this.push(new THREE.Matrix4().makeBasis(u, v, d).setPosition(p[0], p[1], p[2]));
    this.box([-r, -r, 0], [r, r, len], col, col, snowTop);
    this.pop();
  }

  /** Wheel or drum: an n-gon disc of radius r and half-thickness t, centred at c, axis along `axis`. */
  wheel(c: V3, axis: V3, r: number, t: number, sides: number, col: RGB, hub: RGB = col): void {
    const d = new THREE.Vector3(axis[0], axis[1], axis[2]).normalize();
    const up = Math.abs(d.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const u = new THREE.Vector3().crossVectors(up, d).normalize();
    const v = new THREE.Vector3().crossVectors(d, u).normalize();
    this.push(new THREE.Matrix4().makeBasis(u, d, v).setPosition(c[0], c[1], c[2]));
    this.cylinder(0, 0, -t, t, r, r, sides, col, false);
    for (let i = 0; i < sides; i++) {
      const a0 = (i / sides) * Math.PI * 2;
      const a1 = ((i + 1) / sides) * Math.PI * 2;
      const p0: V3 = [Math.cos(a0) * r, 0, Math.sin(a0) * r];
      const p1: V3 = [Math.cos(a1) * r, 0, Math.sin(a1) * r];
      this.tri([0, t, 0], [p0[0], t, p0[2]], [p1[0], t, p1[2]], hub, col, col, [0, 1, 0]);
      this.tri([0, -t, 0], [p0[0], -t, p0[2]], [p1[0], -t, p1[2]], hub, col, col, [0, -1, 0]);
    }
    this.pop();
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('aColor', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aData', new THREE.Float32BufferAttribute(this.data, 2));
    g.setAttribute('aSurf', new THREE.Float32BufferAttribute(this.surfData, 3));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }

  get triangles(): number {
    return this.pos.length / 9;
  }
}
