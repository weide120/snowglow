import * as THREE from 'three/webgpu';
import { Fn, attribute, cameraViewMatrix, float, mix, positionLocal, positionWorld, smoothstep, uniform, uv, varying, vec3 } from 'three/tsl';
import { World } from '../gen/terrain';
import { forestShadow } from './lighting';
import { N, U } from './shared';

/**
 * The snow skis and boards throw up: a puff behind each edge that cuts, a cloud where someone brakes.
 * Each puff is written once, when it is thrown; from then on the graphics card moves it.
 */
export interface Spray {
  mesh: THREE.Mesh;
  /** throw a puff from a place, with a speed (m/s), so large */
  throw(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number): void;
  /** every frame, after the puffs of the frame are thrown; `dt` 0 while the game stands still */
  update(dt: number): void;
}

const LIFE = 0.85;

/** `MAX`: puffs in the air at once. */
export function createSpray(world: World, MAX = 420): Spray {
  const quad = new THREE.PlaneGeometry(2, 2);
  const g = new THREE.InstancedBufferGeometry();
  g.index = quad.index;
  for (const k of ['position', 'normal', 'uv']) g.setAttribute(k, quad.getAttribute(k));
  const from = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4).fill(-1e6), 4);
  const way = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
  from.setUsage(THREE.DynamicDrawUsage);
  way.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('aFrom', from);
  g.setAttribute('aWay', way);
  g.instanceCount = MAX;
  const clock: N = uniform(0);
  const F: N = attribute('aFrom', 'vec4');
  const W: N = attribute('aWay', 'vec4');
  const age: N = clock.sub(F.w).div(LIFE);
  const alive: N = age.greaterThanEqual(0).and(age.lessThan(1)).select(float(1), float(0));
  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  mat.positionNode = Fn(() => {
    const t: N = age.mul(LIFE);
    // (slowed by the air, and falling back)
    const at: N = F.xyz.add(W.xyz.mul(t).mul(float(1).sub(age.mul(0.4)))).add(vec3(0, t.mul(t).mul(-2.6), 0));
    const size: N = W.w.abs().mul(mix(float(0.45), float(1.5), age.clamp(0, 1).sqrt())).mul(alive);
    const V: N = cameraViewMatrix;
    const right = vec3(V.element(0).x, V.element(1).x, V.element(2).x);
    const up = vec3(V.element(0).y, V.element(1).y, V.element(2).y);
    return at.add(right.mul(positionLocal.x).add(up.mul(positionLocal.y)).mul(size));
  })();
  const facing: N = varying(W.w.greaterThan(0).select(float(1), float(0)));
  // (no sunlight on it where the mountain or a cloud stands in the way, nor over a slope that faces away from it)
  mat.colorNode = Fn(() => vec3(0.95, 0.97, 1).mul(U.ambient.mul(0.5).add(U.sunColor.mul(0.26).mul(forestShadow(positionWorld).x).mul(facing))))();
  mat.opacityNode = Fn(() => {
    const p: N = uv().sub(0.5).mul(2);
    return float(1).sub(smoothstep(0.1, 1, p.length())).mul(float(1).sub(age.clamp(0, 1))).mul(0.7);
  })();
  const mesh = new THREE.Mesh(g, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  mesh.visible = false;
  let next = 0;
  let time = 0;
  let last = -10;
  let fresh = false;
  return {
    mesh,
    throw(x, y, z, vx, vy, vz, size) {
      from.setXYZW(next, x, y, z, time);
      const l = U.lightDir.value as THREE.Vector3;
      const lit = l.y - (l.x * (world.heightAt(x + 3, z) - world.heightAt(x - 3, z)) + l.z * (world.heightAt(x, z + 3) - world.heightAt(x, z - 3))) / 6 > 0.03;
      way.setXYZW(next, vx, vy, vz, lit ? size : -size);
      next = (next + 1) % MAX;
      last = time;
      fresh = true;
    },
    update(dt) {
      time += Math.min(0.1, dt);
      clock.value = time;
      if (fresh) from.needsUpdate = way.needsUpdate = true;
      fresh = false;
      mesh.visible = time - last < LIFE;
    },
  };
}
