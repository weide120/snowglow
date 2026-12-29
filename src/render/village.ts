import * as THREE from 'three/webgpu';
import { HOUSE_SCALE } from '../gen/houses';
import { World } from '../gen/terrain';
import { addChurch } from './buildings';
import { addHouse } from './houseModels';
import { MeshBuilder } from './meshBuilder';

export interface Buildings {
  mesh: THREE.Mesh;
  count: number;
}

const M = () => new THREE.Matrix4();

/** The village as it stood before the resort came: its church and its houses, from the world's own list of them. */
/** (the lone farms, far out along the valley, are part of it: it is left out only where none of the valley floor is in view) */
export function createBuildings(world: World, material: THREE.Material): Buildings {
  const b = new MeshBuilder();
  const S = HOUSE_SCALE;
  for (const h of world.houses) {
    b.push(M().makeTranslation(h.x, h.y, h.z).multiply(M().makeRotationY(h.rot)).multiply(M().makeScale(S, S, S)));
    if (h.role === 'church') addChurch(b);
    else addHouse(b, h);
    b.pop();
  }
  const mesh = new THREE.Mesh(b.build(), material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return { mesh, count: world.houses.length };
}
