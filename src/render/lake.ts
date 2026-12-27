import * as THREE from 'three/webgpu';
import { Fn, Loop, abs, cameraPosition, color, dot, exp, float, length, max, min, mix, normalize, positionWorld, reflect, select, sin, smoothstep, step, texture, time, vec2, vec3, vec4 } from 'three/tsl';
import { World } from '../gen/terrain';
import { REGION, REGION_RES, applyWorldLighting, regionHeight, regionHeights, worldShadow } from './lighting';
import { noiseTexture } from './noiseTex';
import { N, U, cloudField, cloudThreshold, hazeColor, skyRadiance, viewDirWorld } from './shared';
import type { TerrainTextures } from './terrain';

/** One point of the lake's depth map every so many metres. */
const TEXEL = 2;
/** How far beyond the lake's own radii its map reaches: past the bank that holds the water in. */
const REACH = 1.75;

export interface LakeMap {
  /** R: metres of water over the bed (negative on land). G: 1 in the lake's own water, falling to 0 over the 12 m of shore around it. */
  tex: THREE.DataTexture;
  /** the map's north-west corner and its size, m */
  x0: number;
  z0: number;
  sx: number;
  sz: number;
}

let mapped: { world: World; map: LakeMap } | null = null;

/**
 * How deep the water is at every point of the lake, and which water belongs to it. The valley
 * floor further along may lie below the lake's level; only what is joined to the middle of the
 * lake is water. Made once for a mountain: the water and the ground both read it.
 */
export function lakeMap(world: World): LakeMap {
  if (mapped?.world === world) return mapped.map;
  const k = world.lake;
  const padX = k.rx * REACH + 24;
  const padZ = k.rz * REACH + 24;
  const w = Math.ceil((padX * 2) / TEXEL);
  const h = Math.ceil((padZ * 2) / TEXEL);
  const x0 = k.x - (w * TEXEL) / 2;
  const z0 = k.z - (h * TEXEL) / 2;
  const depth = new Float32Array(w * h);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) depth[j * w + i] = k.level - world.heightAt(x0 + (i + 0.5) * TEXEL, z0 + (j + 0.5) * TEXEL);
  }
  // The ground is a grid of 8 m, and where a bank holds the water in its edge follows the grid in
  // steps. The water is drawn to a smoothed shore that lies just inside the true one everywhere:
  // the steps are left dry, as shingle.
  const smooth = (src: Float32Array): Float32Array => {
    const R = 4;
    const tmp = new Float32Array(w * h);
    const out = new Float32Array(w * h);
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        let sum = 0;
        for (let d = -R; d <= R; d++) sum += src[j * w + Math.min(w - 1, Math.max(0, i + d))];
        tmp[j * w + i] = sum / (R * 2 + 1);
      }
    }
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        let sum = 0;
        for (let d = -R; d <= R; d++) sum += tmp[Math.min(h - 1, Math.max(0, j + d)) * w + i];
        out[j * w + i] = sum / (R * 2 + 1);
      }
    }
    return out;
  };
  const eased = smooth(smooth(depth));
  for (let n = 0; n < w * h; n++) depth[n] = Math.min(depth[n], eased[n] - 0.45);
  // flood from the middle of the lake
  const own = new Uint8Array(w * h);
  const stack: number[] = [];
  const seed = (h >> 1) * w + (w >> 1);
  if (depth[seed] > 0) {
    own[seed] = 1;
    stack.push(seed);
  }
  while (stack.length) {
    const c = stack.pop()!;
    const ci = c % w;
    const cj = (c / w) | 0;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const i = ci + di;
      const j = cj + dj;
      if (i < 1 || j < 1 || i >= w - 1 || j >= h - 1) continue;
      const n = j * w + i;
      if (own[n] || depth[n] <= 0) continue;
      own[n] = 1;
      stack.push(n);
    }
  }
  // how near each point of the shore is to that water: steps of one point, out to SHORE of them
  const SHORE = 6;
  const near = new Uint8Array(w * h);
  let ring: number[] = [];
  for (let n = 0; n < w * h; n++) {
    if (!own[n]) continue;
    near[n] = SHORE + 1;
    ring.push(n);
  }
  for (let d = SHORE; d > 0 && ring.length; d--) {
    const next: number[] = [];
    for (const c of ring) {
      const ci = c % w;
      const cj = (c / w) | 0;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const i = ci + di;
        const j = cj + dj;
        if (i < 1 || j < 1 || i >= w - 1 || j >= h - 1) continue;
        const n = j * w + i;
        if (near[n]) continue;
        near[n] = d;
        next.push(n);
      }
    }
    ring = next;
  }
  const data = new Uint16Array(w * h * 2);
  for (let n = 0; n < w * h; n++) {
    data[n * 2] = THREE.DataUtils.toHalfFloat(Math.max(-4, Math.min(12, depth[n])));
    data[n * 2 + 1] = THREE.DataUtils.toHalfFloat(near[n] / (SHORE + 1));
  }
  const tex = new THREE.DataTexture(data, w, h, THREE.RGFormat, THREE.HalfFloatType);
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  const map = { tex, x0, z0, sx: w * TEXEL, sz: h * TEXEL };
  mapped = { world, map };
  return map;
}

/**
 * The top of the land over the whole region, trees included: the height map with the forest
 * standing on it (12 m where it is dense), inside the playable square where the forest is known.
 * What a ray from the lake is walked through to find what the water mirrors.
 */
function landTops(world: World, tex: TerrainTextures): THREE.DataTexture {
  const heights = regionHeights(world);
  const mask = tex.mask.image.data as Uint8Array;
  const n = tex.mask.image.width as number;
  const data = new Uint16Array(REGION_RES * REGION_RES);
  for (let j = 0; j < REGION_RES; j++) {
    const v = (((j + 0.5) / REGION_RES - 0.5) * REGION) / world.size + 0.5;
    for (let i = 0; i < REGION_RES; i++) {
      const u = (((i + 0.5) / REGION_RES - 0.5) * REGION) / world.size + 0.5;
      const k = j * REGION_RES + i;
      let top = heights[k];
      if (u >= 0 && u < 1 && v >= 0 && v < 1) top += (mask[(Math.floor(v * n) * n + Math.floor(u * n)) * 4 + 1] / 255) * 12;
      data[k] = THREE.DataUtils.toHalfFloat(top - 1000);
    }
  }
  const out = new THREE.DataTexture(data, REGION_RES, REGION_RES, THREE.RedFormat, THREE.HalfFloatType);
  out.minFilter = out.magFilter = THREE.LinearFilter;
  out.wrapS = out.wrapT = THREE.ClampToEdgeWrapping;
  out.colorSpace = THREE.NoColorSpace;
  out.generateMipmaps = false;
  out.needsUpdate = true;
  return out;
}

/** A point turned about the origin: breaks up the grid of a tiled noise. */
const turned = (p: N, a: number): N => vec2(p.x.mul(Math.cos(a)).sub(p.y.mul(Math.sin(a))), p.x.mul(Math.sin(a)).add(p.y.mul(Math.cos(a))));
/** Two unrelated readings of the fine noise at a place, centred on zero: a slope for a ripple. */
const slopeAt = (uv: N): N => vec2(texture(noiseTexture, uv).b, texture(noiseTexture, uv.add(vec2(0.37, 0.61))).b).sub(0.5);

/**
 * The sky as water mirrors it: the scattering sky and the cloud deck of the sky dome, without the
 * discs of sun and moon (their light on the water is the glitter path, added apart). Returns the
 * colour, and in alpha how much cloud is in that direction.
 */
const skyMirror = Fn(([dir]: N[]) => {
  const col: N = skyRadiance(dir).toVar();
  const plane: N = dir.xz.div(max(dir.y, 0).add(0.09));
  const n: N = cloudField(plane);
  const thr: N = cloudThreshold();
  const alpha: N = smoothstep(thr, thr.add(0.15), n).mul(smoothstep(0.012, 0.15, dir.y));
  const sunFlat: N = normalize(U.sunDir.xz.add(vec2(1e-4, 0)));
  const n2: N = cloudField(plane.add(sunFlat.mul(0.1)));
  const lit: N = smoothstep(-0.1, 0.1, n.sub(n2));
  const thick: N = smoothstep(thr, thr.add(0.42), n);
  const cs: N = dot(dir, U.sunDir);
  const sunCol: N = U.cloudLight.mul(0.3);
  const silver = max(cs, 0).pow(7).mul(1.5);
  const bright = sunCol.mul(float(0.8).add(silver));
  const shade = U.ambient.mul(0.36).add(sunCol.mul(0.16));
  const mixLit = lit.mul(0.78).add(0.22).mul(float(1).sub(thick.mul(0.5)));
  const cloudCol: N = mix(shade, bright, mixLit).toVar();
  cloudCol.assign(mix(skyRadiance(vec3(dir.x, 0.06, dir.z)), cloudCol, smoothstep(0.0, 0.22, dir.y)));
  col.assign(mix(col, cloudCol, alpha));
  const grey: N = U.ambient.mul(float(0.36).add(mixLit.mul(0.08)));
  col.assign(mix(col, grey, U.overcast.mul(0.9)));
  return vec4(col, alpha);
});

/**
 * The lake: clear water over a bed that shelves away, mirroring sky and mountains; ice under snow
 * in winter. `mirror` is how many steps a mirrored ray takes through the mountains (0: sky only).
 */
export function createLake(world: World, tex: TerrainTextures, mirror = 36): THREE.Mesh {
  const k = world.lake;
  const map = lakeMap(world);
  const geo = new THREE.PlaneGeometry(map.sx, map.sz, 1, 1);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshStandardNodeMaterial({ metalness: 0, transparent: true, depthWrite: false });

  const P: N = positionWorld;
  const here: N = texture(map.tex, P.xz.sub(vec2(map.x0, map.z0)).div(vec2(map.sx, map.sz)));
  /** metres of water over the bed; 0 at the shore */
  const depth: N = here.r;
  /** 1 in the lake's own water, 0 in any other hollow that lies below its level */
  const own: N = smoothstep(0.88, 0.98, here.g);
  const winter: N = float(1).sub(U.season);
  const camDist: N = length(P.sub(cameraPosition));
  const view: N = viewDirWorld();
  const nLow: N = texture(noiseTexture, P.xz.mul(0.0031));
  const nMid: N = texture(noiseTexture, P.xz.mul(0.017));

  // ── ice ──
  // It takes the lake from the middle and leaves it from the shore: in a thaw the margins open first.
  const margin: N = float(1).sub(smoothstep(0.0, 2.5, depth));
  const ice: N = smoothstep(0.15, 0.35, winter.mul(1.4).sub(margin.mul(0.5)).sub(nLow.g.mul(0.5)));
  // snow lies on it while it lies in the valley; the wind scours patches of it down to dark ice
  const lying: N = float(1).sub(smoothstep(k.level - 60, k.level + 30, U.snowLine));
  const scour: N = smoothstep(0.56, 0.72, nLow.r.mul(0.7).add(nMid.g.mul(0.3)));
  const snowOn: N = lying.mul(float(1).sub(scour.mul(0.9)));

  // ── the surface ──
  // Ripples run with the wind, in patches: where a gust touches down the water is ruffled, between
  // them it lies smooth and mirrors. Three sizes, each turned against the others.
  const drift: N = U.windDir.mul(time);
  const gust: N = smoothstep(0.36, 0.64, texture(noiseTexture, P.xz.mul(0.0017).add(drift.mul(0.0026))).r);
  const ruffle: N = mix(float(0.16), float(1), gust)
    .mul(U.windStrength.mul(1.6).add(0.14).min(1.3))
    .mul(mix(float(0.3), float(1), smoothstep(0.05, 1.2, depth)));
  const waves: N = slopeAt(turned(P.xz, 0.6).mul(0.0113).add(drift.mul(0.011)))
    .mul(0.4)
    .add(slopeAt(turned(P.xz, -1.15).mul(0.0271).sub(drift.mul(0.019))).mul(0.62))
    .add(slopeAt(turned(P.xz, 2.3).mul(0.083).add(drift.mul(0.047))).mul(0.5))
    .mul(ruffle)
    // seen from afar and at a low angle the wavelets blur into one another: what is left is a gentle wobble
    .mul(mix(float(1), float(0.2), smoothstep(40, 420, camDist)))
    .mul(0.22);
  // ice is still: only the unevenness it froze with
  const frozen: N = vec2(nMid.r.sub(0.5), nMid.b.sub(0.5)).mul(0.035);
  const tilt: N = mix(waves, frozen, ice);
  const normal: N = normalize(vec3(tilt.x.negate(), 1, tilt.y.negate()));
  const cosT: N = max(dot(view.negate(), normal), 0);
  const fresnel: N = float(0.02).add(float(0.98).mul(float(1).sub(cosT).pow(5)));
  const bounce: N = reflect(view, normal);
  const R: N = normalize(vec3(bounce.x, max(bounce.y, 0.015), bounce.z));

  // ── the mountains in the water ──
  // The mirrored ray is walked out through the height map of the region until it meets the land.
  const half = world.size / 2;
  const tops = mirror > 0 ? landTops(world, tex) : null;
  const landTop = (xz: N): N => texture(tops!, xz.div(REGION).add(0.5)).level(float(0)).r.add(1000);
  /** each step this much longer than the last, to reach 6 km in the steps there are */
  const stride = Math.pow(6000 / 14, 1 / Math.max(1, mirror));
  const mirrorLand = Fn(([from, dir]: N[]) => {
    const t: N = float(14).toVar();
    const tAbove: N = float(0).toVar();
    const tHit: N = float(-1).toVar();
    const tNear: N = float(14).toVar();
    const clearMin: N = float(1000).toVar();
    Loop(mirror, () => {
      const p: N = from.add(dir.mul(t));
      const clear: N = p.y.sub(landTop(p.xz));
      // clearance as an angle seen from the water: gives the skyline a soft edge instead of steps
      const c: N = clear.div(t.mul(0.012).add(0.6));
      const open: N = tHit.lessThan(0);
      tAbove.assign(select(open.and(clear.greaterThanEqual(0)), t, tAbove));
      tHit.assign(select(open.and(clear.lessThan(0)), t, tHit));
      tNear.assign(select(c.lessThan(clearMin), t, tNear));
      clearMin.assign(min(clearMin, c));
      t.mulAssign(stride);
    });
    // close in on where it went into the hillside
    const a: N = tAbove.toVar();
    const b: N = select(tHit.greaterThan(0), tHit, tNear).toVar();
    Loop(5, () => {
      const m: N = a.add(b).mul(0.5);
      const under: N = from.y.add(dir.y.mul(m)).lessThan(landTop(from.xz.add(dir.xz.mul(m))));
      a.assign(select(under, a, m));
      b.assign(select(under, m, b));
    });
    const at: N = select(tHit.greaterThan(0), b, tNear);
    const xz: N = from.xz.add(dir.xz.mul(at));
    const y: N = regionHeight(xz);
    // the land there, painted the way the terrain is, in a few strokes
    const e = 26;
    const gx: N = regionHeight(xz.add(vec2(e, 0))).sub(regionHeight(xz.sub(vec2(e, 0)))).div(e * 2);
    const gz: N = regionHeight(xz.add(vec2(0, e))).sub(regionHeight(xz.sub(vec2(0, e)))).div(e * 2);
    const n: N = normalize(vec3(gx.negate(), 1, gz.negate()));
    const slope: N = float(1).sub(n.y);
    const inside: N = step(abs(xz.x), half).mul(step(abs(xz.y), half));
    const wooded: N = texture(tex.mask, xz.div(world.size).add(0.5)).level(float(0)).g.mul(inside);
    const beyond: N = float(1).sub(smoothstep(1760, 1930, y)).mul(float(1).sub(smoothstep(0.16, 0.27, slope))).mul(float(1).sub(inside)).mul(0.6);
    const forest: N = max(wooded, beyond);
    const ground: N = mix(mix(color('#5f9136'), color('#9a9a55'), smoothstep(1480, 1960, y)), color('#958f86'), smoothstep(1960, 2260, y)).toVar();
    ground.assign(mix(ground, color('#93845a'), winter.mul(0.86)));
    ground.assign(mix(ground, mix(color('#22382d'), color('#2c4f2a'), U.season), forest.mul(0.9)));
    const rock: N = smoothstep(0.25, 0.37, slope);
    const base: N = mix(ground, color(world.rockTones[1]), rock).toVar();
    const snowBase: N = smoothstep(U.snowLine.sub(30), U.snowLine.add(60), y.add(n.z.negate().mul(170)));
    const snow: N = snowBase.mul(float(1).sub(smoothstep(0.2, 0.36, slope))).mul(float(1).sub(forest.mul(0.7)));
    base.assign(mix(base, color('#eef3fa'), snow));
    const sun: N = U.sunColor.mul(max(dot(n, U.lightDir), 0)).mul(worldShadow(vec3(xz.x, y.add(2), xz.y)));
    const skyLight: N = U.ambient.mul(n.y.mul(0.5).add(0.5));
    const lit: N = base.mul(sun.add(skyLight)).mul(1 / Math.PI);
    const haze: N = float(1).sub(exp(at.mul(U.fogDensity).mul(-1.6)));
    const cover: N = float(1).sub(smoothstep(0, 1, clearMin));
    return vec4(mix(lit, hazeColor(dir), haze), cover);
  });

  // ── what the surface sends back ──
  const mirrored = Fn(() => {
    const sky: N = skyMirror(R);
    const lit: N = worldShadow(P);
    // the sun's path on the water: a hard core that the ripples break into glitter, in a soft glow
    const cs: N = max(dot(R, U.sunDir), 0);
    const up: N = smoothstep(-0.02, 0.03, U.sunDir.y);
    const sunPath: N = U.sunColor.mul(cs.pow(2400).mul(18).add(cs.pow(140).mul(0.2))).mul(up).mul(lit).mul(float(1).sub(sky.a));
    const cm: N = max(dot(R, U.moonDir), 0);
    const moonPath: N = vec3(0.75, 0.82, 1.0).mul(cm.pow(2600).mul(1.6).add(cm.pow(260).mul(0.035))).mul(U.night).mul(float(1).sub(sky.a));
    const above: N = sky.rgb.add(sunPath).add(moonPath);
    if (!tops) return above;
    const land: N = mirrorLand(P, R);
    return mix(above, land.rgb, land.a);
  });

  mat.colorNode = Fn(() => {
    // water: the pale bed shows through the shallows, then the green of a mountain lake, then the deep
    const bed = mix(color('#a39a7c'), color('#7d8468'), nMid.g);
    const shallows = mix(bed, color('#43ad9f'), smoothstep(0.0, 0.8, depth));
    const water: N = mix(shallows, mix(color('#0c4257'), color('#0a3448'), nLow.b), float(1).sub(exp(depth.mul(-0.24)))).toVar();
    // a thin bright line where it laps the shore
    const lap = smoothstep(0.0, 0.04, depth).mul(float(1).sub(smoothstep(0.06, sin(time.mul(0.7).add(nMid.r.mul(14))).mul(0.07).add(0.26), depth)));
    water.assign(mix(water, color('#d9e8e3'), lap.mul(0.4)));
    water.mulAssign(float(1).sub(fresnel));

    // ice: dark and clear where the wind has swept it, with the white lines of old cracks; snow elsewhere
    const near = float(1).sub(smoothstep(350, 900, camDist));
    const crack = float(1)
      .sub(smoothstep(0.0, 0.014, abs(texture(noiseTexture, turned(P.xz, 0.4).mul(0.0057)).g.sub(0.5))))
      .add(float(1).sub(smoothstep(0.0, 0.01, abs(texture(noiseTexture, turned(P.xz, 1.9).mul(0.0083)).g.sub(0.47)))))
      .min(1)
      .mul(near);
    const bare = mix(mix(color('#27434f'), color('#47707c'), nMid.r), color('#cfe2ea'), crack.mul(0.55));
    const drifted = mix(color('#e3ecf6'), color('#f6f9fd'), nMid.b);
    return mix(water, mix(bare, drifted, snowOn), ice);
  })();
  // the mirror is the light the surface sends back; snow on the ice sends back none of it
  mat.emissiveNode = mirrored().mul(fresnel).mul(mix(float(1), float(1).sub(snowOn).mul(0.6), ice));
  // (the sun's own glint is in the mirror: the lit surface underneath is matt)
  mat.roughnessNode = float(1);
  // the edge of the water thins out over the last hand's breadth
  mat.opacityNode = smoothstep(0.0, 0.16, depth).mul(own);

  applyWorldLighting(mat);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(k.x, k.level, k.z);
  mesh.receiveShadow = true;
  mesh.renderOrder = -5;
  return mesh;
}
