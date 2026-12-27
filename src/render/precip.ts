import * as THREE from 'three/webgpu';
import { Fn, abs, cameraPosition, cross, float, fract, hash, instanceIndex, length, mix, normalize, positionGeometry, positionWorld, sin, smoothstep, step, time, uint, uniform, uv, vec3, vec4 } from 'three/tsl';
import { N, U } from './shared';

export interface Precipitation {
  mesh: THREE.InstancedMesh;
  /**
   * @param amount how hard it falls, 0..1
   * @param rain 0 snow .. 1 rain, where the camera is
   * @param windX wind on the ground plane, m/s
   */
  update(dt: number, camera: THREE.Camera, amount: number, rain: number, windX: number, windZ: number): void;
}

/**
 * Falling snow and rain: a box of flakes that travels with the camera. Each flake keeps its place
 * in the world as the camera moves (the box wraps around it), so flying through a snowfall feels
 * like moving through it, not dragging it along. In rain the flakes stretch into streaks along
 * the way they fall.
 */
export function createPrecipitation(count = 16000): Precipitation {
  const BOX = 48;
  const uAmount: N = uniform(0);
  const uRain: N = uniform(0);
  const uOffset: N = uniform(new THREE.Vector3());
  const uRight: N = uniform(new THREE.Vector3(1, 0, 0));
  const uUp: N = uniform(new THREE.Vector3(0, 1, 0));
  const uFall: N = uniform(new THREE.Vector3(0, -1, 0));

  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  const seed: N = uint(instanceIndex).mul(uint(7919)).add(uint(13));
  const r1: N = hash(seed);
  const r2: N = hash(seed.add(uint(11)));
  const r3: N = hash(seed.add(uint(23)));
  const r4: N = hash(seed.add(uint(37)));
  // the lighter the fall, the fewer of the flakes are out
  const alive: N = step(r4, uAmount);

  mat.positionNode = Fn(() => {
    const drift = vec3(sin(time.mul(1.3).add(r1.mul(40))), 0, sin(time.mul(1.1).add(r2.mul(40)))).mul(0.4).mul(float(1).sub(uRain));
    const place: N = vec3(r1, r2, r3).mul(BOX).add(uOffset).add(drift);
    const rel: N = fract(place.sub(cameraPosition).div(BOX)).sub(0.5).mul(BOX);
    const centre: N = cameraPosition.add(rel);
    const wide: N = mix(float(0.028).add(r3.mul(0.034)), float(0.008), uRain).mul(alive);
    const tall: N = mix(wide, float(0.28).add(r1.mul(0.22)), uRain).mul(alive);
    const upMix: N = mix(uUp, uFall.negate(), uRain);
    const up: N = normalize(upMix);
    const toCam: N = normalize(cameraPosition.sub(centre));
    const rightMix: N = mix(uRight, cross(up, toCam), uRain);
    const right: N = normalize(rightMix);
    const p: N = positionGeometry;
    return centre.add(right.mul(p.x.mul(2).mul(wide))).add(up.mul(p.y.mul(2).mul(tall)));
  })();

  // lit by the sky like the snow on the ground, so flakes are grey at dusk and dark at night
  const light: N = U.ambient.mul(0.95).add(U.sunColor.mul(0.07));
  mat.colorNode = vec4(light.mul(mix(float(1), float(0.72), uRain)), 1);
  mat.opacityNode = Fn(() => {
    // flakes brushing the lens would be saucers: they fade out before they get there
    const near: N = smoothstep(mix(float(1.2), float(3), uRain), mix(float(4), float(9), uRain), length(positionWorld.sub(cameraPosition)));
    const q: N = uv().sub(0.5).mul(2);
    const flake = float(1).sub(smoothstep(0.35, 1, length(q)));
    const streak = float(1).sub(smoothstep(0.1, 1, abs(q.x))).mul(float(1).sub(smoothstep(0.6, 1, abs(q.y))));
    return mix(flake.mul(0.9), streak.mul(0.26), uRain).mul(near);
  })();

  const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), mat, count);
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.visible = false;
  mesh.renderOrder = 5;

  const off = new THREE.Vector3();
  const vel = new THREE.Vector3();
  return {
    mesh,
    update(dt, camera, amount, rain, windX, windZ) {
      mesh.visible = amount > 0.01;
      if (!mesh.visible) return;
      // flakes drift down and are carried by the wind; rain drops straight and fast
      const fall = 1.4 + rain * 9.5;
      vel.set(windX * (0.55 - rain * 0.25), -fall, windZ * (0.55 - rain * 0.25));
      off.addScaledVector(vel, dt);
      off.set(((off.x % BOX) + BOX) % BOX, ((off.y % BOX) + BOX) % BOX, ((off.z % BOX) + BOX) % BOX);
      uOffset.value.copy(off);
      uFall.value.copy(vel).normalize();
      uAmount.value = Math.min(1, amount * 1.15);
      uRain.value = rain;
      uRight.value.setFromMatrixColumn(camera.matrixWorld, 0);
      uUp.value.setFromMatrixColumn(camera.matrixWorld, 1);
    },
  };
}
