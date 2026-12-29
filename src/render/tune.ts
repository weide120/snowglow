import type { InstancedMesh } from 'three/webgpu';

/**
 * The savings that leave the near picture alone, each with a switch. All on in the game. A
 * measuring page (tools/perf/probe.js) turns one off to show what it saves and that the picture
 * is the same without it.
 */
export const tune = {
  /** the sky worked out a few rows a frame and blended in, instead of all at once in one frame */
  skySlices: true,
  /** ground that lies beyond the reach of its close-up detail is drawn without working that detail out */
  farGround: true,
  /** while no planning view is up, the ground is drawn without working the views out */
  leanGround: true,
  /** by day the ground is drawn without working out the lights of the night on it */
  dayGround: true,
  /** chairs, cabins and their riders are drawn in a few boxes from as far off as people on the snow are */
  liftFar: true,
  /** for looking at those few boxes from close by: the distance they are drawn from, in metres (0: the usual one) */
  liftFarAt: 0,
  /** a lift out of the picture (and too far outside it to throw a shadow into it) is not placed or drawn */
  liftCull: true,
  /** the grass is drawn block by block, and a block out of the picture is not drawn */
  grassCull: true,
  /** each tree changes model at its own distance across a band, and far off trees are drawn in bigger batches; off: a whole chunk changes at once */
  treeBlend: true,
  /** of each tree model only the trees that can need it from where the eye is are sent to be drawn (the rest would be drawn at no size) */
  treeHeads: true,
  /** while the sun is behind the eye or down, its shafts (added at a strength of nothing) are not worked out */
  shaftSkip: true,
  /** boulders are drawn square by square, a square out of the picture not at all, and from far off only those that still cover a point of the picture */
  rocksFar: true,
  /** the scene's four samples a point are thrown away once they are merged into one: nothing reads them after that (read once, when the after-effects are built) */
  leanStore: true,
  /** the after-effects read a one-sample copy of the scene's depth, not the first of its four samples a point each time (read once, when they are built) */
  depthCopy: true,
  /** what cannot show is not sent to be drawn: avalanche blocks while no heap lies, a race's people while no race is run, a lift neither in the picture nor able to throw a shadow into it, a building out of the picture */
  unseen: true,
  /** tracks and prints go to the graphics card when a piece of them changed, not in every frame */
  stillBuffers: true,
  /** the wind's and the snow's lie of the land are worked out again only when ground or forest changed */
  fieldsOnChange: true,
};

/**
 * Marks what an instanced mesh draws for sending to the graphics card: the places in use, not all it has
 * room for (six thousand places for fifty people). What lies beyond its count is never drawn.
 */
export function sendInstances(mesh: InstancedMesh): void {
  if (mesh.count <= 0) return;
  for (const a of [mesh.instanceMatrix, mesh.instanceColor]) {
    if (!a) continue;
    a.clearUpdateRanges();
    if (tune.stillBuffers && mesh.count < a.count) a.addUpdateRange(0, mesh.count * a.itemSize);
    a.needsUpdate = true;
  }
}
