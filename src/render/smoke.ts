import * as THREE from 'three/webgpu';
import { Fn, attribute, cameraViewMatrix, float, fract, hash, mix, positionLocal, sin, smoothstep, uniform, uv, vec2, vec3, texture } from 'three/tsl';
import { HOUSE_SCALE, houseLocal } from '../gen/houses';
import { World } from '../gen/terrain';
import { chimneyOf } from './houseModels';
import { noiseTexture } from './noiseTex';
import { N, U } from './shared';

/**
 * Smoke from the village's chimneys: soft puffs that rise, widen, lean with the wind and thin out.
 * The graphics card moves them, from one clock; the processor does nothing for them but tell the time.
 */
export interface Smoke {
  mesh: THREE.Mesh;
  /** `cold` 0..1: how many of the stoves are lit and how hard they draw */
  update(dt: number, cold: number, camera: THREE.Camera): void;
}

const PUFFS = 7;

export function createSmoke(world: World): Smoke | null {
  const at: number[] = [];
  for (const h of world.houses) {
    if (h.role === 'church' || h.seed % 5 === 0) continue;
    const c = chimneyOf(h);
    const [x, z] = houseLocal(h, c[0], c[2]);
    for (let i = 0; i < PUFFS; i++) at.push(x, h.y + (c[1] + 0.35) * HOUSE_SCALE, z, i / PUFFS + ((h.seed * 0.137) % 1));
  }
  if (!at.length) return null;
  const centre = world.hamlet ?? world.village;
  const n = at.length / 4;
  const g = new THREE.InstancedBufferGeometry();
  const quad = new THREE.PlaneGeometry(2, 2);
  g.index = quad.index;
  g.setAttribute('position', quad.getAttribute('position'));
  g.setAttribute('normal', quad.getAttribute('normal'));
  g.setAttribute('uv', quad.getAttribute('uv'));
  g.setAttribute('aPuff', new THREE.InstancedBufferAttribute(new Float32Array(at), 4));
  g.instanceCount = n;
  const clock: N = uniform(0);
  const strength: N = uniform(1);
  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  const puff: N = attribute('aPuff', 'vec4');
  /** how far through its life a puff is, 0 at the chimney */
  const life: N = fract(puff.w.add(clock.div(8)));
  const own: N = hash(puff.w.mul(977).floor().add(puff.x.floor()));
  mat.positionNode = Fn(() => {
    const rise = life.mul(13).sub(life.mul(life).mul(3.5));
    const drift = U.wind.mul(life.mul(life)).mul(1.5);
    const sway = vec2(sin(clock.mul(0.7).add(own.mul(6.28))), sin(clock.mul(0.53).add(own.mul(11)))).mul(life.mul(0.7));
    const centre: N = puff.xyz.add(vec3(drift.x.add(sway.x), rise, drift.y.add(sway.y)));
    const size: N = mix(float(0.5), float(2.7), life.sqrt()).mul(own.mul(0.4).add(0.8));
    // turned to the eye: the camera's own right and up
    const V: N = cameraViewMatrix;
    const right = vec3(V.element(0).x, V.element(1).x, V.element(2).x);
    const up = vec3(V.element(0).y, V.element(1).y, V.element(2).y);
    return centre.add(right.mul(positionLocal.x).add(up.mul(positionLocal.y)).mul(size));
  })();
  mat.colorNode = Fn(() => {
    const day = U.ambient.mul(0.55).add(U.sunColor.mul(0.2));
    return vec3(0.93, 0.94, 0.97).mul(day);
  })();
  mat.opacityNode = Fn(() => {
    const p: N = uv().sub(0.5).mul(2);
    const soft = float(1).sub(smoothstep(0.15, 1, p.length()));
    const torn = texture(noiseTexture, uv().mul(0.22).add(vec2(own, own.mul(7.7)))).g.mul(0.9).add(0.45);
    return soft.mul(torn).mul(smoothstep(0, 0.08, life)).mul(float(1).sub(life).pow(1.3)).mul(0.5).mul(strength);
  })();
  const mesh = new THREE.Mesh(g, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  return {
    mesh,
    update(dt, cold, camera) {
      clock.value += Math.min(0.1, dt);
      strength.value = cold;
      // (from across the valley it is not to be seen)
      mesh.visible = cold > 0.02 && Math.hypot(camera.position.x - centre.x, camera.position.z - centre.z) < 900;
    },
  };
}
