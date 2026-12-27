import * as THREE from 'three/webgpu';
import { Fn, dot, float, floor, fract, hash, length, max, mix, normalize, positionLocal, smoothstep, time, vec2, vec3 } from 'three/tsl';
import { N, U, cloudField, cloudThreshold, skyRadiance } from './shared';

/** Sky dome: scattering sky, sun and moon discs, stars. Follows the camera. */
export function createSky(): THREE.Mesh {
  const geo = new THREE.SphereGeometry(1, 64, 32);
  const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false });

  mat.colorNode = Fn(() => {
    const dir: N = normalize(positionLocal);
    const col: N = skyRadiance(dir).toVar();

    // below the horizon the dome reads as distant haze
    const below = smoothstep(0.0, -0.25, dir.y);
    col.assign(mix(col, col.mul(0.72), below));

    // cloud deck, projected onto a curved ceiling so it does not smear at the horizon
    const plane: N = dir.xz.div(max(dir.y, 0).add(0.09));
    const n: N = cloudField(plane);
    const thr: N = cloudThreshold();
    const alpha: N = smoothstep(thr, thr.add(0.15), n).mul(smoothstep(0.012, 0.15, dir.y));
    const sunFlat: N = normalize(U.sunDir.xz.add(vec2(1e-4, 0)));
    const n2: N = cloudField(plane.add(sunFlat.mul(0.1)));
    const lit: N = smoothstep(-0.1, 0.1, n.sub(n2));
    const thick: N = smoothstep(thr, thr.add(0.42), n);

    // sun disc: oversized and very bright so bloom gives it a soft corona
    const cs: N = dot(dir, U.sunDir);
    const disc = smoothstep(0.99986, 0.99994, cs);
    const above = smoothstep(-0.02, 0.01, dir.y);
    col.addAssign(U.sunColor.mul(disc).mul(above).mul(55).mul(float(1).sub(alpha)));

    // moon
    const cm = dot(dir, U.moonDir);
    const moon = smoothstep(0.99975, 0.99988, cm);
    const halo = max(cm, 0).pow(900).mul(0.05);
    col.addAssign(vec3(0.75, 0.82, 1.0).mul(moon.mul(1.2).add(halo.mul(2.2))).mul(U.night).mul(float(1).sub(alpha)));

    // stars: one candidate per cell of a direction-space grid
    const p: N = dir.mul(210);
    const cell: N = floor(p);
    const seed = cell.x.add(cell.y.mul(157.31)).add(cell.z.mul(113.77));
    const h = hash(seed);
    const jitter = vec3(hash(seed.add(1.7)), hash(seed.add(5.1)), hash(seed.add(9.3))).sub(0.5).mul(0.6);
    const d = length(fract(p).sub(0.5).sub(jitter));
    const twinkle = float(0.75).add(float(0.25).mul(time.mul(h.mul(4).add(1.5)).add(h.mul(40)).sin()));
    const star = smoothstep(0.11, 0.0, d).mul(smoothstep(0.86, 1.0, h)).mul(twinkle);
    const starCol = mix(vec3(1.0, 0.86, 0.72), vec3(0.75, 0.86, 1.0), hash(seed.add(3.3)));
    col.addAssign(starCol.mul(star).mul(U.night).mul(smoothstep(-0.02, 0.2, dir.y)).mul(0.36).mul(float(1).sub(alpha)));

    // clouds: sunlit edges, sky-lit cores, a silver lining toward the sun
    const sunCol: N = U.cloudLight.mul(0.3);
    const silver = max(cs, 0).pow(7).mul(1.5);
    const bright = sunCol.mul(float(0.8).add(silver));
    const shade = U.ambient.mul(0.36).add(sunCol.mul(0.16));
    const mixLit = lit.mul(0.78).add(0.22).mul(float(1).sub(thick.mul(0.5)));
    const cloudCol: N = mix(shade, bright, mixLit).toVar();
    // distant cloud sinks into the haze
    cloudCol.assign(mix(skyRadiance(vec3(dir.x, 0.06, dir.z)), cloudCol, smoothstep(0.0, 0.22, dir.y)));
    col.assign(mix(col, cloudCol, alpha));
    // a closed deck: grey from horizon to zenith, a little texture left in it
    const grey: N = U.ambient.mul(float(0.36).add(mixLit.mul(0.08)));
    col.assign(mix(col, grey, U.overcast.mul(0.9)));

    return col;
  })();

  const mesh = new THREE.Mesh(geo, mat);
  mesh.scale.setScalar(30000);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  return mesh;
}
