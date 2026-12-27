import * as THREE from 'three/webgpu';
import { attribute, vec4 } from 'three/tsl';
import { World } from '../gen/terrain';
import { SLOPE_BASE } from '../sim/resort';
import { N, U } from './shared';

/** Distance between the arrows of the slope map, metres. */
const SPACING = 96;

export interface MapAids {
  mesh: THREE.InstancedMesh;
  /** the ground changed: point the arrows again the next time they are shown */
  invalidate(): void;
  update(): void;
}

/**
 * Arrows on the slope map: each points the way the ground falls, and is longer the steeper
 * it is. Together with the contour lines they show which way a run laid there would go.
 */
export function createMapAids(world: World): MapAids {
  // one arrow lying in the xz plane, pointing +z, one unit long: a dark rim under a white face
  const pos: number[] = [];
  const tint: number[] = [];
  const idx: number[] = [];
  const layer = (grow: number, y: number, c: number) => {
    const base = pos.length / 3;
    const sw = 0.1 + grow;
    const hw = 0.3 + grow * 1.6;
    const z0 = -0.5 - grow * 0.5;
    const zn = 0.12 - grow * 0.9;
    const z1 = 0.5 + grow * 1.1;
    const v = [
      [-sw, z0], [sw, z0], [sw, zn], [-sw, zn], // shaft
      [-hw, zn], [hw, zn], [0, z1], // head
    ];
    for (const p of v) {
      pos.push(p[0], y, p[1]);
      tint.push(c, c, c);
    }
    idx.push(base, base + 2, base + 1, base, base + 3, base + 2, base + 4, base + 6, base + 5);
  };
  layer(0.07, 0, 0.06);
  layer(0, 0.3, 1);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('tint', new THREE.Float32BufferAttribute(tint, 3));
  geo.setIndex(idx);

  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  mat.colorNode = vec4((attribute('tint', 'vec3') as N).mul(U.overlayGain), 1);
  mat.opacityNode = (U.slopeMap as N).mul(0.9);
  mat.fog = false;

  const half = world.size / 2;
  const side = Math.floor((world.size - 2 * 60) / SPACING) + 1;
  const mesh = new THREE.InstancedMesh(geo, mat, side * side);
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  mesh.visible = false;

  const m = new THREE.Matrix4();
  const f = new THREE.Vector3();
  const r = new THREE.Vector3();
  const up = new THREE.Vector3();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  const place = () => {
    const e = SLOPE_BASE / 2;
    let k = 0;
    for (let j = 0; j < side; j++) {
      for (let i = 0; i < side; i++) {
        const x = -half + 60 + i * SPACING;
        const z = -half + 60 + j * SPACING;
        const gx = (world.heightAt(x + e, z) - world.heightAt(x - e, z)) / SLOPE_BASE;
        const gz = (world.heightAt(x, z + e) - world.heightAt(x, z - e)) / SLOPE_BASE;
        const grade = Math.hypot(gx, gz);
        if (grade < 0.025) {
          m.makeScale(0, 0, 0);
        } else {
          // lie along the fall line, tilted with the ground
          f.set(-gx / grade, -grade, -gz / grade).normalize();
          r.set(f.z, 0, -f.x).normalize();
          up.crossVectors(f, r).normalize();
          if (up.y < 0) up.negate();
          const len = Math.min(88, 16 + grade * 130);
          m.makeBasis(r, up, f);
          s.set(26, 1, len);
          m.scale(s);
          // the tallest ground under the arrow, so it never dips into a bump
          let y = world.heightAt(x, z);
          for (const d of [-0.5, 0.5]) y = Math.max(y, world.heightAt(x + f.x * len * d, z + f.z * len * d) - f.y * len * d);
          p.set(x, y + 3.2, z);
          m.setPosition(p);
        }
        mesh.setMatrixAt(k++, m);
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
  };

  let stale = true;
  return {
    mesh,
    invalidate() {
      stale = true;
    },
    update() {
      const on = U.slopeMap.value > 0.01;
      mesh.visible = on;
      if (on && stale) {
        stale = false;
        place();
      }
    },
  };
}
