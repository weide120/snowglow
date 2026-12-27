import * as THREE from 'three/webgpu';
import {
  Fn,
  acos,
  asin,
  cameraPosition,
  clamp,
  dot,
  exp,
  float,
  length,
  max,
  mix,
  normalize,
  positionWorld,
  smoothstep,
  sqrt,
  texture,
  time,
  uniform,
  vec2,
  vec3,
} from 'three/tsl';
import { Atmosphere, SKY_H, SKY_W } from './atmosphere';
import { noiseTexture } from './noiseTex';
import { WORLD_SIZE } from '../gen/terrain';

/* eslint-disable @typescript-eslint/no-explicit-any */
export type N = any;

export const atmosphere = new Atmosphere();

/** Uniforms shared by every material. Updated once per frame by the environment. */
export const U = {
  /** direction to the sun (may be below the horizon) */
  sunDir: uniform(new THREE.Vector3(0.3, 0.6, 0.5).normalize()) as N,
  /** direction to the active key light: the sun by day, the moon by night */
  lightDir: uniform(new THREE.Vector3(0.3, 0.6, 0.5).normalize()) as N,
  moonDir: uniform(new THREE.Vector3(-0.3, 0.6, -0.5).normalize()) as N,
  /** direct sun colour at ground level (HDR) */
  sunColor: uniform(new THREE.Color(1, 1, 1)) as N,
  /** where the sun's shadow map lies: its middle, the two directions across it, and half its side in metres */
  shadowCentre: uniform(new THREE.Vector3()) as N,
  shadowRight: uniform(new THREE.Vector3(1, 0, 0)) as N,
  shadowUp: uniform(new THREE.Vector3(0, 0, 1)) as N,
  shadowReach: uniform(1e9) as N,
  /** direct light on high cloud (HDR) */
  cloudLight: uniform(new THREE.Color(1, 1, 1)) as N,
  /** sky irradiance, used as ambient tint */
  ambient: uniform(new THREE.Color(0.3, 0.4, 0.6)) as N,
  /** 0 = deep winter, 1 = high summer */
  season: uniform(0) as N,
  /** 0 none .. 1 fog lying in the valley: whitens the haze */
  mist: uniform(0) as N,
  /** 0 broken cloud at most .. 1 a closed grey deck: flat light, no shadows */
  overcast: uniform(0) as N,
  /** altitude above which snow covers the ground, m; far below the valley when it lies everywhere */
  snowLine: uniform(-3000) as N,
  /** 0 = day, 1 = full night */
  night: uniform(0) as N,
  /** haze density at the valley floor, per metre */
  fogDensity: uniform(5.5e-5) as N,
  /** haze scale height falloff, per metre */
  fogFalloff: uniform(1 / 1100) as N,
  /** world height where haze density is measured */
  fogBase: uniform(1040) as N,
  /** wind direction * speed in m/s on the xz plane */
  wind: uniform(new THREE.Vector2(3.2, 1.1)) as N,
  /** wind strength 0 (calm) .. 1 (storm) */
  windStrength: uniform(0.15) as N,
  /** running phase for anything that sways: advances faster in stronger wind */
  windPhase: uniform(0) as N,
  /** how far the cloud deck has drifted, in cloud-field units */
  cloudDrift: uniform(new THREE.Vector2(0, 0)) as N,
  /** fresh snow sitting on trees, 0..1: falls with snowfall, then wind and sun strip it */
  snowLoad: uniform(0.6) as N,
  /** 0..1: lamps and windows are lit (dusk to dawn) */
  lamps: uniform(0) as N,
  /** 0..1: the floodlights along the night-skiing runs are on */
  flood: uniform(0) as N,
  /** the snowcats out at night: where each is (x, z) and the way it faces (x, z); all zero when not out */
  cats: [0, 1, 2, 3, 4, 5].map(() => uniform(new THREE.Vector4(0, 0, 0, 0)) as N),
  /** cloud cover 0..1 */
  cloudCover: uniform(0.42) as N,
  /** planning view: colour the whole mountain by how steep the ground is, 0..1 */
  slopeMap: uniform(0) as N,
  /** planning view: colour the mountain by how much wind reaches each place, 0..1 */
  windMap: uniform(0) as N,
  /** unit vector the prevailing wind blows toward, on the xz plane */
  windDir: uniform(new THREE.Vector2(0.94, 0.34)) as N,
  /** planning view: where people ski, 0..1 */
  trafficMap: uniform(0) as N,
  /** contour lines on the ground, 0..1 */
  contours: uniform(0) as N,
  /** 0..1: the snow map is shown (depth of snow, fresh snow, the freezing level) */
  snowMap: uniform(0) as N,
  /** 1 while the avalanche map is up */
  dangerMap: uniform(0) as N,
  /** altitude of the freezing level, m: drawn as a line on the snow map */
  freezeAlt: uniform(-9000) as N,
  /** the views map: where the mountain has a view, and where the sunset can be watched from, 0..1 */
  viewMap: uniform(0) as N,
  /** 0..1: trees thin out and vanish so a map view shows the ground under them */
  mapFade: uniform(0) as N,
  /** planning view: tint each run by its difficulty, 0..1 */
  runMap: uniform(0) as N,
  /** multiplies unlit overlay colours so they look the same whatever the exposure */
  overlayGain: uniform(1) as N,
  /** landscaping brush on the ground: x, z, radius, visibility 0..1 */
  brush: uniform(new THREE.Vector4(0, 0, 40, 0)) as N,
};

const skyTex = texture(atmosphere.state.texture) as N;
const PI = Math.PI;

/** Sky radiance looking along a world direction. */
export const skyRadiance = Fn(([dir]: N[]) => {
  const el = asin(clamp(dir.y, 0, 1));
  const v = sqrt(el.div(PI / 2));
  const h = normalize(dir.xz.add(vec2(1e-5, 0)));
  const sh = normalize(U.sunDir.xz.add(vec2(1e-5, 0)));
  const u = acos(clamp(dot(h, sh), -1, 1)).div(PI);
  const uv = vec2(u.mul((SKY_W - 1) / SKY_W).add(0.5 / SKY_W), v.mul((SKY_H - 1) / SKY_H).add(0.5 / SKY_H));
  return skyTex.sample(uv).rgb;
});

/** Colour of the haze when looking along a world direction. */
export const hazeColor = Fn(([dir]: N[]) => {
  const flat = normalize(vec3(dir.x, float(0.045), dir.z));
  const horizon = skyRadiance(flat);
  // short air paths scatter blue; long paths converge on the horizon colour
  // under a closed deck the distance is the grey of the cloud, not the glow of a clear horizon
  const air = mix(horizon, U.ambient.mul(0.36), U.overcast.mul(0.7).add(0.22));
  // fog is water, not air: white where the sun is on it, pale grey in the shade
  const grey = vec3(0.3, 0.5, 0.2);
  const white = dot(U.ambient, grey).mul(0.42).add(dot(U.sunColor, grey).mul(max(U.lightDir.y, 0)).mul(0.1));
  return mix(air, vec3(white.mul(0.97), white, white.mul(1.04)), U.mist.mul(0.7));
});

/**
 * Aerial perspective: exponential height fog integrated along the view ray, so valleys
 * hold more haze than summits. Returns the fog amount 0..1 for the current fragment.
 */
export const hazeAmount = Fn(() => {
  const ray = positionWorld.sub(cameraPosition);
  const dist = length(ray);
  const dirY = ray.y.div(max(dist, 1e-3));
  const b = U.fogFalloff;
  const k = dirY.mul(b);
  const kSafe = k.abs().max(1e-5).mul(k.sign().add(0.5).sign());
  const camDensity = exp(cameraPosition.y.sub(U.fogBase).mul(b).negate());
  const integral = U.fogDensity.mul(camDensity).mul(float(1).sub(exp(dist.mul(kSafe).negate()))).div(kSafe);
  const amount = float(1).sub(exp(integral.negate()));
  // the far terrain dissolves completely before its edge
  const edge = smoothstep(10500, 15500, length(positionWorld.xz));
  return clamp(max(amount, edge), 0, 1);
});

export const viewDirWorld = Fn(() => normalize(positionWorld.sub(cameraPosition)));

/** Height of the cloud deck above the valley, metres. Sets how cloud shadows line up with the sky. */
export const CLOUD_HEIGHT = 5200;

/**
 * Raw cloud field, about 0..1, in units of cloud-deck heights. Two scales of noise at
 * different angles hide the tiling; a fine octave roughens the edges.
 */
export const cloudField = Fn(([uv]: N[]) => {
  const p: N = uv.add(U.cloudDrift);
  const q: N = vec2(p.x.mul(0.8).sub(p.y.mul(0.6)), p.x.mul(0.6).add(p.y.mul(0.8)));
  const big = texture(noiseTexture, p.mul(0.17)).g;
  const mid = texture(noiseTexture, q.mul(0.52).add(0.37)).r;
  const fine = texture(noiseTexture, p.mul(2.1)).b;
  return big.mul(0.5).add(mid.mul(0.42)).add(fine.mul(0.1));
});

/** Density threshold for the current cloud cover. */
export const cloudThreshold = Fn(() => mix(float(0.8), float(0.3), U.cloudCover).sub(U.overcast.mul(0.34)));

/** Points across the floodlight map: one every 16 m. */
export let FLOOD_N = Math.round(WORLD_SIZE / 16) + 1;
let floodSpan = WORLD_SIZE;
/** R8: the light the floodlight masts throw on the ground, 255 right under a lamp. Filled by the floodlights. */
export const floodTexture = new THREE.DataTexture(new Uint8Array(FLOOD_N * FLOOD_N), FLOOD_N, FLOOD_N, THREE.RedFormat, THREE.UnsignedByteType);
floodTexture.minFilter = floodTexture.magFilter = THREE.LinearFilter;
floodTexture.wrapS = floodTexture.wrapT = THREE.ClampToEdgeWrapping;
floodTexture.colorSpace = THREE.NoColorSpace;
floodTexture.needsUpdate = true;
/** The floodlight map lies over the whole mountain: say how large that is before anything is drawn. */
export function sizeFloodMap(size: number): void {
  floodSpan = size;
  const n = Math.round(size / 16) + 1;
  if (n === FLOOD_N) return;
  FLOOD_N = n;
  floodTexture.dispose();
  floodTexture.image = { data: new Uint8Array(n * n), width: n, height: n };
  floodTexture.needsUpdate = true;
}

/**
 * Floodlight falling on whatever stands at this place: a cool white, nothing when the lights
 * are off or away from a lit run. Multiply by the surface's own colour and add it as glow.
 */
export function floodLight(p: N = positionWorld): N {
  const st: N = p.xz.div(floodSpan).add(0.5);
  const pools = texture(floodTexture, st.mul((FLOOD_N - 1) / FLOOD_N).add(0.5 / FLOOD_N)).r;
  return vec3(0.86, 0.93, 1.0).mul(pools).mul(U.flood).mul(0.15);
}
