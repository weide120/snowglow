import * as THREE from 'three/webgpu';
import { Fn, abs, attribute, cameraPosition, dot, float, fract, fwidth, max, min, mix, normalWorld, normalize, positionWorld, reflect, smoothstep, step, texture, uniform, vec2, vec3 } from 'three/tsl';
import { applyWorldLighting } from './lighting';
import { noiseTexture } from './noiseTex';
import { N, U, skyRadiance } from './shared';

/** What lies on the roads: snow that has just fallen and is not ploughed yet (0..1), and how wet they are (0..1). */
export const roadState = { fresh: uniform(0) as N, wet: uniform(0) as N };

/**
 * The surface of a road: tarmac with its markings, worn where the wheels run. In winter a film of
 * packed snow lies on it, thin in the wheel tracks and thick in the middle and at the edges; rain
 * and thaw make it dark and let it mirror the sky.
 *
 * `aRoad`: metres off the middle, metres along, how far it reaches on that side, and its kind
 * (0 the valley road, 1 a car park's road in, without markings).
 */
export function createTarmac(): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial({ metalness: 0, roughness: 0.92 });
  const R: N = attribute('aRoad', 'vec4');
  const o: N = R.x;
  const l: N = R.y;
  const side: N = abs(o);
  const isMain: N = float(1).sub(step(0.5, R.w));
  const px: N = max(fwidth(o), 0.012);
  /** a painted line round `at`, so wide: no thinner than a pixel, and fainter instead */
  const line = (d: N, half: number): N => smoothstep(px.mul(0.7).add(half), px.mul(-0.7).add(half), d).mul(min(float(1), float(half * 2.2).div(px).add(0.25)));
  const n1: N = texture(noiseTexture, vec2(o, l).mul(0.021)).r;
  const n2: N = texture(noiseTexture, vec2(o.mul(0.16), l.mul(0.05))).g;
  const fine: N = texture(noiseTexture, vec2(o, l).mul(0.31)).g;
  // how much the wheels have worn: two tracks in each lane
  const lane: N = mix(side.sub(2.05), side.sub(1.45), step(0.5, R.w));
  const track: N = smoothstep(0.62, 0.18, abs(abs(lane).sub(1.12))).mul(smoothstep(4.4, 3.9, side)).toVar();
  const lying: N = smoothstep(U.snowLine.sub(30), U.snowLine.add(50), positionWorld.y);
  // the film of snow: worn off by wheels, blown about in the middle, whole where it is fresh
  const film: N = Fn(() => {
    const edge = smoothstep(R.z.sub(1.5), R.z.sub(0.15), side);
    const middle = smoothstep(0.55, 0.05, side).mul(0.35);
    const park = smoothstep(4.3, 5.0, side).mul(0.42);
    const base = n2.mul(0.9).add(fine.mul(0.3)).sub(0.36).add(edge.mul(0.75)).add(middle).add(park).add(step(0.5, R.w).mul(0.28));
    const thick = base.add(roadState.fresh.mul(1.25)).sub(track.mul(float(0.55).sub(roadState.fresh.mul(0.1))));
    return smoothstep(0.32, 0.85, thick).mul(lying).clamp(0, 1);
  })().toVar();
  const wet: N = max(roadState.wet, lying.mul(track).mul(0.24)).mul(float(1).sub(film)).toVar();

  mat.colorNode = Fn(() => {
    const tar = mix(vec3(0.058, 0.062, 0.07), vec3(0.092, 0.095, 0.1), n1).mul(fine.mul(0.3).add(0.85)).toVar();
    // mended here and there, and seams of pitch across
    const patch = step(0.8, texture(noiseTexture, vec2(o.mul(0.02), l.mul(0.006))).r);
    tar.mulAssign(float(1).sub(patch.mul(0.22)));
    tar.mulAssign(track.mul(0.16).add(0.94));
    // the middle broken, the edges whole, the places for parked cars barred
    const dash = smoothstep(0.0, 0.02, fract(l.div(9)).sub(0.1)).mul(smoothstep(0.0, 0.02, float(0.52).sub(fract(l.div(9)))));
    const paint = line(side, 0.075).mul(dash).add(line(abs(side.sub(3.86)), 0.07));
    const worn = smoothstep(0.1, 0.5, n2.add(fine.mul(0.4))).mul(0.35).add(0.6);
    const col = mix(tar, vec3(0.72, 0.73, 0.72), paint.clamp(0, 1).mul(worn).mul(isMain));
    col.mulAssign(float(1).sub(wet.mul(0.45)));
    // (snow that has been driven on is grey)
    const snow = mix(vec3(0.66, 0.7, 0.76), vec3(0.9, 0.93, 0.98), smoothstep(0.3, 1, film.add(roadState.fresh.mul(0.4))).mul(float(1).sub(track.mul(0.4))));
    return mix(col, snow, film);
  })();
  mat.roughnessNode = float(0.92).sub(wet.mul(0.55));
  mat.emissiveNode = Fn(() => {
    const view: N = normalize(positionWorld.sub(cameraPosition));
    const r: N = reflect(view, normalWorld);
    const f = float(1).sub(max(dot(view.negate(), normalWorld), 0)).pow(4);
    return skyRadiance(normalize(vec3(r.x, max(r.y, 0.03), r.z))).mul(f.mul(0.5).add(0.015)).mul(wet).mul(fine.mul(0.5).add(0.6));
  })();
  applyWorldLighting(mat);
  return mat;
}
