import * as THREE from 'three/webgpu';

/**
 * Physically based sky. A single-scattering model of Earth's atmosphere (Rayleigh, Mie and
 * ozone) is integrated on the CPU into a small lookup texture whenever the sun moves: a few
 * rows a frame, and blended in, so that no frame waits for a whole sky. The same model gives
 * the sun's colour after passing through the air and the ambient light, so sunrise, sunset
 * and twilight colours all follow from the sun angle.
 */

const RG = 6360e3; // ground radius
const RA = 6460e3; // top of atmosphere
const HR = 8000; // Rayleigh scale height
const HM = 1200; // Mie scale height
const BETA_R = [5.802e-6, 13.558e-6, 33.1e-6];
const BETA_M_SCA = 3.996e-6;
const BETA_M_EXT = 4.44e-6;
const BETA_O = [0.65e-6, 1.881e-6, 0.085e-6];
const MIE_G = 0.78;
/** Camera white balance: midday sun reads as near-white, so snow is white and shadows are blue. */
const WB = [0.9, 1.0, 1.17];

const NH = 32;
const NMU = 96;
const MU_MIN = -0.3;
const H_MAX = RA - RG;

export const SKY_W = 64;
export const SKY_H = 32;

/** Column densities (Rayleigh, Mie, ozone) from altitude h toward zenith-cosine mu, to space. */
const columnTable = new Float32Array(NH * NMU * 3);
let tableReady = false;

function buildColumnTable(): void {
  for (let a = 0; a < NH; a++) {
    const u = a / (NH - 1);
    const h = H_MAX * u * u;
    const r = RG + h + 1;
    for (let b = 0; b < NMU; b++) {
      const mu = MU_MIN + ((1 - MU_MIN) * b) / (NMU - 1);
      const k = (a * NMU + b) * 3;
      const disc = r * r * (mu * mu - 1) + RG * RG;
      if (mu < 0 && disc > 0) {
        // ray hits the planet: the sun is behind the Earth
        columnTable[k] = columnTable[k + 1] = columnTable[k + 2] = 1e12;
        continue;
      }
      const L = -r * mu + Math.sqrt(Math.max(0, r * r * (mu * mu - 1) + RA * RA));
      const steps = 48;
      let cR = 0;
      let cM = 0;
      let cO = 0;
      for (let s = 0; s < steps; s++) {
        const t = (L * (s + 0.5)) / steps;
        const hs = Math.sqrt(r * r + t * t + 2 * r * t * mu) - RG;
        const ds = L / steps;
        cR += Math.exp(-hs / HR) * ds;
        cM += Math.exp(-hs / HM) * ds;
        cO += Math.max(0, 1 - Math.abs(hs - 25000) / 15000) * ds;
      }
      columnTable[k] = cR;
      columnTable[k + 1] = cM;
      columnTable[k + 2] = cO;
    }
  }
  tableReady = true;
}

const _col = [0, 0, 0];
function columnTo(h: number, mu: number): number[] {
  const fa = Math.sqrt(Math.min(Math.max(h, 0), H_MAX) / H_MAX) * (NH - 1);
  const fb = ((Math.min(Math.max(mu, MU_MIN), 1) - MU_MIN) / (1 - MU_MIN)) * (NMU - 1);
  const a0 = Math.min(NH - 2, Math.floor(fa));
  const b0 = Math.min(NMU - 2, Math.floor(fb));
  const ta = fa - a0;
  const tb = fb - b0;
  for (let c = 0; c < 3; c++) {
    const v00 = columnTable[(a0 * NMU + b0) * 3 + c];
    const v01 = columnTable[(a0 * NMU + b0 + 1) * 3 + c];
    const v10 = columnTable[((a0 + 1) * NMU + b0) * 3 + c];
    const v11 = columnTable[((a0 + 1) * NMU + b0 + 1) * 3 + c];
    _col[c] = (v00 * (1 - tb) + v01 * tb) * (1 - ta) + (v10 * (1 - tb) + v11 * tb) * ta;
  }
  return _col;
}

/** Fraction of sunlight (r, g, b) reaching altitude h when the sun's zenith cosine is mu. */
export function sunTransmittance(h: number, mu: number, out: number[]): number[] {
  const c = columnTo(h, mu);
  for (let ch = 0; ch < 3; ch++) {
    out[ch] = Math.exp(-(BETA_R[ch] * c[0] + BETA_M_EXT * c[1] + BETA_O[ch] * c[2]));
  }
  return out;
}

export interface SkyState {
  /** HDR sky radiance lookup: u = azimuth from the sun (0..pi), v = sqrt(elevation / 90deg) */
  texture: THREE.DataTexture;
  /** direct light colour * intensity at ground level */
  sunLight: THREE.Color;
  /** direct light reaching high cloud (stays lit after ground sunset) */
  cloudLight: THREE.Color;
  /** irradiance from the sky dome onto a horizontal surface */
  skyIrradiance: THREE.Color;
  /** average radiance near the horizon, for haze */
  horizon: THREE.Color;
  zenith: THREE.Color;
}

/** How far the sun moves (radians of elevation) before the sky is worked out again. */
const SKY_STEP = 0.0015;
/** Rows of the sky worked out in a frame, and so the frames one sky takes. */
const SKY_ROWS = 4;
const SKY_FRAMES = SKY_H / SKY_ROWS;

/** One sky: its radiance, and the light it gives. */
interface SkyKey {
  /** the sun elevation it is for */
  el: number;
  lin: Float32Array;
  irr: number[];
  horizon: number[];
  zenith: number[];
}
const skyKey = (): SkyKey => ({ el: 99, lin: new Float32Array(SKY_W * SKY_H * 3), irr: [0, 0, 0], horizon: [0, 0, 0], zenith: [0, 0, 0] });

export class Atmosphere {
  readonly state: SkyState;
  private data = new Uint16Array(SKY_W * SKY_H * 4);
  /** the sky that is being left, the one that is being come to, the one that is worked on, and what is shown (between the first two) */
  private from = skyKey();
  private to = skyKey();
  private work = skyKey();
  private cur = skyKey();
  /** next row of the sky in hand (SKY_H: none in hand) */
  private row = SKY_H;
  /** how far the blend from one sky to the next has come, 0..1 */
  private blend = 1;
  private lastEl = 99;
  /** observer altitude in metres */
  altitude = 1500;
  /** sun irradiance above the atmosphere, in scene light units */
  sunPower = 5.5;
  /** extra haze: 1 = clear mountain air */
  turbidity = 1;

  constructor() {
    if (!tableReady) buildColumnTable();
    const tex = new THREE.DataTexture(this.data, SKY_W, SKY_H, THREE.RGBAFormat, THREE.HalfFloatType);
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.colorSpace = THREE.NoColorSpace;
    tex.generateMipmaps = false;
    this.state = {
      texture: tex,
      sunLight: new THREE.Color(),
      cloudLight: new THREE.Color(),
      skyIrradiance: new THREE.Color(),
      horizon: new THREE.Color(),
      zenith: new THREE.Color(),
    };
  }

  /** The sun elevation of the sky that is up, or being blended to (99 before the first). */
  get shown(): number {
    return this.to.el;
  }

  /** Recompute the sky for a sun elevation (radians, may be negative): all of it, at once, and put it up. */
  update(sunElevation: number): void {
    this.work.el = sunElevation;
    this.row = 0;
    this.rows(SKY_H);
    this.finish(this.work);
    const done = this.work;
    this.work = this.to;
    this.to = done;
    this.blend = 1;
    this.lastEl = sunElevation;
    this.show(this.to, this.to, 1);
  }

  /**
   * The same sky without a frame that waits for it: call every frame with where the sun is. A sky
   * is worked out a few rows a frame, for where the sun will be by the time it is fully up, and
   * blended in over as many frames again, so the sky follows the sun in a line through skies that
   * are each exact, at any game speed. While the sun stands still nothing is done.
   */
  follow(sunElevation: number): void {
    const moved = this.lastEl > 90 ? 0 : sunElevation - this.lastEl;
    this.lastEl = sunElevation;
    if (this.row >= SKY_H) {
      // (the lead is kept short where the night is run through in a second: there the sky is black anyway)
      const lead = Math.max(-0.12, Math.min(0.12, moved * SKY_FRAMES * 2));
      const aim = Math.max(-1.57, Math.min(1.57, sunElevation + lead));
      if (Math.abs(aim - this.to.el) > SKY_STEP) {
        this.work.el = aim;
        this.row = 0;
      }
    }
    if (this.row < SKY_H) {
      this.rows(SKY_ROWS);
      if (this.row >= SKY_H) {
        this.finish(this.work);
        // from what is shown now, to the new one
        const c = this.cur;
        const f = this.from;
        f.lin.set(c.lin);
        for (let k = 0; k < 3; k++) {
          f.irr[k] = c.irr[k];
          f.horizon[k] = c.horizon[k];
          f.zenith[k] = c.zenith[k];
        }
        const done = this.work;
        this.work = this.to;
        this.to = done;
        this.blend = 0;
      }
    }
    if (this.blend < 1) {
      this.blend = Math.min(1, this.blend + 1 / SKY_FRAMES);
      this.show(this.from, this.to, this.blend);
    }
  }

  /** Put up the sky a share `t` of the way from one to another. */
  private show(a: SkyKey, b: SkyKey, t: number): void {
    const c = this.cur;
    const la = a.lin;
    const lb = b.lin;
    const lc = c.lin;
    const data = this.data;
    const one = THREE.DataUtils.toHalfFloat(1);
    for (let p = 0, o = 0, k = 0; p < SKY_W * SKY_H; p++, o += 4, k += 3) {
      const r = la[k] + (lb[k] - la[k]) * t;
      const g = la[k + 1] + (lb[k + 1] - la[k + 1]) * t;
      const bl = la[k + 2] + (lb[k + 2] - la[k + 2]) * t;
      lc[k] = r;
      lc[k + 1] = g;
      lc[k + 2] = bl;
      data[o] = THREE.DataUtils.toHalfFloat(Math.min(r, 60000));
      data[o + 1] = THREE.DataUtils.toHalfFloat(Math.min(g, 60000));
      data[o + 2] = THREE.DataUtils.toHalfFloat(Math.min(bl, 60000));
      data[o + 3] = one;
    }
    for (let k = 0; k < 3; k++) {
      c.irr[k] = a.irr[k] + (b.irr[k] - a.irr[k]) * t;
      c.horizon[k] = a.horizon[k] + (b.horizon[k] - a.horizon[k]) * t;
      c.zenith[k] = a.zenith[k] + (b.zenith[k] - a.zenith[k]) * t;
    }
    const st = this.state;
    st.texture.needsUpdate = true;
    st.skyIrradiance.setRGB(c.irr[0], c.irr[1], c.irr[2]);
    st.horizon.setRGB(c.horizon[0], c.horizon[1], c.horizon[2]);
    st.zenith.setRGB(c.zenith[0], c.zenith[1], c.zenith[2]);
  }

  /**
   * Direct light for a sun elevation: cheap, so it is asked for every frame and follows the sun
   * exactly whatever the sky is doing.
   */
  light(sunElevation: number): void {
    const E = this.sunPower;
    const sy = Math.sin(sunElevation);
    const tmp = this.tmpA;
    const st = this.state;
    // Direct sunlight. Measured at summit height, so the last red light lingers on the peaks
    // after the valley has lost the sun (the mountain-shadow pass decides who still sees it).
    sunTransmittance(2600, sy + 0.014, tmp);
    const disc = smooth(-0.052, -0.012, sunElevation);
    st.sunLight.setRGB(E * WB[0] * tmp[0] * disc, E * WB[1] * tmp[1] * disc, E * WB[2] * tmp[2] * disc);
    // High cloud sees the sun for longer.
    sunTransmittance(7000, sy + 0.035, tmp);
    const disc2 = smooth(-0.11, -0.02, sunElevation);
    st.cloudLight.setRGB(E * WB[0] * tmp[0] * disc2, E * WB[1] * tmp[1] * disc2, E * WB[2] * tmp[2] * disc2);
  }

  private readonly tmpA = [0, 0, 0];
  private readonly tmpB = [0, 0, 0];

  /** Work out the next `count` rows of the sky in hand. */
  private rows(count: number): void {
    const sunElevation = this.work.el;
    const E = this.sunPower;
    const sy = Math.sin(sunElevation);
    const sx = Math.cos(sunElevation);
    const r0 = RG + this.altitude;
    const N = 22;
    const mieScale = this.turbidity;
    const tmp = this.tmpA;
    const tmp2 = this.tmpB;
    const lin = this.work.lin;
    const end = Math.min(SKY_H, this.row + count);

    for (let j = this.row; j < end; j++) {
      const v = j / (SKY_H - 1);
      const el = v * v * (Math.PI / 2);
      const dy = Math.sin(el);
      const dh = Math.cos(el);
      for (let i = 0; i < SKY_W; i++) {
        const phi = (i / (SKY_W - 1)) * Math.PI;
        const dx = dh * Math.cos(phi);
        const dz = dh * Math.sin(phi);
        const cosT = dx * sx + dy * sy;
        // 0 toward the sun or in full daylight, 1 looking away from a sun at or below the horizon
        const dusk = (0.5 - 0.5 * Math.cos(phi)) * smooth(0.06, -0.06, sy);
        // distance to the top of the atmosphere
        const L = -r0 * dy + Math.sqrt(r0 * r0 * (dy * dy - 1) + RA * RA);
        let tR = 0;
        let tM = 0;
        let tO = 0;
        let inR0 = 0, inR1 = 0, inR2 = 0;
        let inM0 = 0, inM1 = 0, inM2 = 0;
        let ms0 = 0, ms1 = 0, ms2 = 0;
        for (let s = 0; s < N; s++) {
          const f0 = s / N;
          const f1 = (s + 1) / N;
          const fm = (s + 0.5) / N;
          const t = L * fm * fm;
          const ds = L * (f1 * f1 - f0 * f0);
          const px = dx * t;
          const py = r0 + dy * t;
          const pz = dz * t;
          const r = Math.sqrt(px * px + py * py + pz * pz);
          const h = r - RG;
          const dR = Math.exp(-h / HR);
          const dM = Math.exp(-h / HM) * mieScale;
          const dO = Math.max(0, 1 - Math.abs(h - 25000) / 15000);
          tR += dR * ds * 0.5;
          tM += dM * ds * 0.5;
          tO += dO * ds * 0.5;
          const mus = (px * sx + py * sy) / r;
          sunTransmittance(h, mus, tmp);
          // crude multiple scattering: light that reaches this air after bouncing once already
          sunTransmittance(h + 4000, mus + 0.16, tmp2);
          if (dusk > 0) {
            // Around twilight that borrowed light must not paint a second sunset opposite the
            // sun: there the air sits in the Earth's shadow, so it is dim and has lost its colour.
            const lum = (tmp2[0] + tmp2[1] + tmp2[2]) / 3;
            tmp2[0] = (tmp2[0] + (lum * 0.78 - tmp2[0]) * dusk * 0.9) * (1 - 0.62 * dusk);
            tmp2[1] = (tmp2[1] + (lum * 0.94 - tmp2[1]) * dusk * 0.9) * (1 - 0.62 * dusk);
            tmp2[2] = (tmp2[2] + (lum * 1.18 - tmp2[2]) * dusk * 0.9) * (1 - 0.62 * dusk);
          }
          for (let c = 0; c < 3; c++) {
            const tv = Math.exp(-(BETA_R[c] * tR + BETA_M_EXT * tM + BETA_O[c] * tO));
            const a = tv * tmp[c] * ds;
            const b = tv * tmp2[c] * ds;
            if (c === 0) { inR0 += dR * a; inM0 += dM * a; ms0 += (dR * BETA_R[0] + dM * BETA_M_SCA) * b; }
            else if (c === 1) { inR1 += dR * a; inM1 += dM * a; ms1 += (dR * BETA_R[1] + dM * BETA_M_SCA) * b; }
            else { inR2 += dR * a; inM2 += dM * a; ms2 += (dR * BETA_R[2] + dM * BETA_M_SCA) * b; }
          }
          tR += dR * ds * 0.5;
          tM += dM * ds * 0.5;
          tO += dO * ds * 0.5;
        }
        const phaseR = (3 / (16 * Math.PI)) * (1 + cosT * cosT);
        const g = MIE_G;
        const phaseM = ((3 / (8 * Math.PI)) * ((1 - g * g) * (1 + cosT * cosT))) / ((2 + g * g) * Math.pow(1 + g * g - 2 * g * cosT, 1.5));
        const msPhase = 0.22 / (4 * Math.PI);
        const k = (j * SKY_W + i) * 3;
        lin[k] = E * WB[0] * (BETA_R[0] * phaseR * inR0 + BETA_M_SCA * phaseM * inM0 + msPhase * ms0);
        lin[k + 1] = E * WB[1] * (BETA_R[1] * phaseR * inR1 + BETA_M_SCA * phaseM * inM1 + msPhase * ms1);
        lin[k + 2] = E * WB[2] * (BETA_R[2] * phaseR * inR2 + BETA_M_SCA * phaseM * inM2 + msPhase * ms2);
      }
    }
    this.row = end;
  }

  /** The last touches to a sky whose rows are done: the glow of the night, and the light the whole dome gives. */
  private finish(key: SkyKey): void {
    const sunElevation = key.el;
    const E = this.sunPower;
    const lin = key.lin;
    // Night floor: faint airglow so the sky never goes to pure black.
    const night = 1 - smooth(-0.3, -0.08, sunElevation);
    let irr0 = 0, irr1 = 0, irr2 = 0;
    let hz0 = 0, hz1 = 0, hz2 = 0;
    let hzN = 0;
    for (let j = 0; j < SKY_H; j++) {
      const v = j / (SKY_H - 1);
      const el = v * v * (Math.PI / 2);
      // d(el) for this row under the sqrt mapping
      const dEl = ((2 * v) / (SKY_H - 1)) * (Math.PI / 2) + 1e-4;
      const w = Math.sin(el) * Math.cos(el) * dEl * ((2 * Math.PI) / SKY_W);
      const glow = E * (0.0008 + 0.0011 * (1 - v)) * night;
      for (let i = 0; i < SKY_W; i++) {
        const k = (j * SKY_W + i) * 3;
        lin[k] += glow * 0.55;
        lin[k + 1] += glow * 0.75;
        lin[k + 2] += glow * 1.5;
        irr0 += lin[k] * w;
        irr1 += lin[k + 1] * w;
        irr2 += lin[k + 2] * w;
        if (j >= 2 && j <= 5) {
          hz0 += lin[k];
          hz1 += lin[k + 1];
          hz2 += lin[k + 2];
          hzN++;
        }
      }
    }
    key.irr[0] = irr0;
    key.irr[1] = irr1;
    key.irr[2] = irr2;
    key.horizon[0] = hz0 / hzN;
    key.horizon[1] = hz1 / hzN;
    key.horizon[2] = hz2 / hzN;
    const zk = ((SKY_H - 1) * SKY_W + SKY_W / 2) * 3;
    key.zenith[0] = lin[zk];
    key.zenith[1] = lin[zk + 1];
    key.zenith[2] = lin[zk + 2];
  }
}

function smooth(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/**
 * Direction to the sun for a local solar time. World axes: +x east, +y up, +z south.
 * @param hour local solar time, 0..24
 * @param dayOfYear 1..365
 * @param latitudeDeg observer latitude
 */
export function sunDirection(hour: number, dayOfYear: number, latitudeDeg: number, out: THREE.Vector3): THREE.Vector3 {
  const lat = (latitudeDeg * Math.PI) / 180;
  const decl = ((-23.44 * Math.PI) / 180) * Math.cos((2 * Math.PI * (dayOfYear + 10)) / 365);
  const H = ((hour - 12) * 15 * Math.PI) / 180;
  const up = Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(H);
  const east = -Math.cos(decl) * Math.sin(H);
  const north = Math.sin(decl) * Math.cos(lat) - Math.cos(decl) * Math.sin(lat) * Math.cos(H);
  return out.set(east, up, -north).normalize();
}
