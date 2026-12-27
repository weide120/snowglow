import * as THREE from 'three/webgpu';
import { Fn, Loop, abs, dot, float, fog, length, max, min, mix, normalize, positionWorld, smoothstep, texture, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import { World } from '../gen/terrain';
import { CLOUD_HEIGHT, N, U, cloudField, cloudThreshold, hazeAmount, hazeColor, viewDirWorld } from './shared';

/** Side of the square, centred on the map, covered by mountain-scale shadows. */
export const REGION = 15360;
export const REGION_RES = 768;

let sampled: { world: World; heights: Float32Array } | null = null;
/** The land of the whole region on a coarse grid (20 m a point), row by row from north-west: measured once for a mountain. */
export function regionHeights(world: World): Float32Array {
  if (sampled?.world === world) return sampled.heights;
  const heights = new Float32Array(REGION_RES * REGION_RES);
  for (let j = 0; j < REGION_RES; j++) {
    const z = ((j + 0.5) / REGION_RES - 0.5) * REGION;
    for (let i = 0; i < REGION_RES; i++) heights[j * REGION_RES + i] = world.heightAt(((i + 0.5) / REGION_RES - 0.5) * REGION, z);
  }
  sampled = { world, heights };
  return heights;
}
const SHADOW_RES = 1024;

// A 1x1 placeholder keeps materials valid before a world is loaded.
const placeholder = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
placeholder.needsUpdate = true;
const horizonTex: N = texture(placeholder);
const regionTex: N = texture(placeholder);

/**
 * Height of the land at a world position (x, z), from the coarse map of the whole region (20 m a
 * point, out to the haze). For marching rays through the mountains in a shader: sampled without
 * derivatives, so it may be used inside loops.
 */
export const regionHeight = (xz: N): N => regionTex.sample(xz.div(REGION).add(0.5)).level(float(0)).r.add(1000);
const uCloudShadow = uniform(0.62);

/** The share of direct light the drifting clouds leave at a world position. */
function underClouds(p: N): N {
  // follow the sun ray up to the cloud deck
  const up = max(U.lightDir.y, 0.12);
  const hit = p.xz.add(U.lightDir.xz.div(up).mul(float(CLOUD_HEIGHT).sub(p.y.sub(1000))));
  const n = cloudField(hit.div(CLOUD_HEIGHT));
  const thr = cloudThreshold();
  const cloud = smoothstep(thr.sub(0.02), thr.add(0.2), n);
  return float(1).sub(cloud.mul(uCloudShadow));
}

/** Fraction of direct light reaching a world position: mountain shadow times drifting cloud shadow. */
export const worldShadow = Fn(([p]: N[]) => horizonTex.sample(p.xz.div(REGION).add(0.5)).r.mul(underClouds(p)));

/**
 * The shade a forest gives itself, for where the sun's shadow map does not tell it. Within the map's
 * reach trees shade one another and the ground between them; beyond it, and round the trees outside
 * the square (which cast no shadow), a low sun would leave the forest standing bright beside the dusk
 * of the near one. So the same shade is reckoned there, from how high the sun stands above the slope:
 * `crowns` is the share of the light the trees keep, `floor` the share that reaches the ground under
 * full forest, each between `low` (the sun in the plane of the slope or behind it: `from`) and `high`
 * (`to`). The numbers were fitted to the shadow map itself, tile by tile over winter and summer days
 * seen from above, so that the two join without a seam.
 */
const FOREST_SHADE = {
  crowns: { low: 0.05, high: 0.9, from: -0.3, to: 0.9 },
  floor: { low: 0.06, high: 0.97, from: 0.25, to: 1.1 },
};

/**
 * For forest and its floor: x the light left by mountain and cloud (as worldShadow), y the share of
 * it the crowns keep through the forest's own shade, z the share that reaches the ground under full
 * forest. y and z are for use beyond the shadow map only (beyondShadowMap).
 */
export const forestShadow = Fn(([p]: N[]) => {
  const h: N = horizonTex.sample(p.xz.div(REGION).add(0.5));
  return vec3(h.r.mul(underClouds(p)), h.g, h.b);
});

/** 0 where the sun's shadow map tells the shadows at a world position, rising to 1 where it no longer reaches. */
export const beyondShadowMap = Fn(([p]: N[]) => {
  const rel: N = p.sub(U.shadowCentre);
  return smoothstep(0.8, 0.97, max(abs(dot(rel, U.shadowRight)), abs(dot(rel, U.shadowUp))).div(U.shadowReach));
});

/** Hook every lit material through here so mountain-scale and cloud shadows apply to all of them. */
export function applyWorldLighting(mat: THREE.NodeMaterial): void {
  mat.receivedShadowNode = Fn(([shadow]: N[]) => shadow.mul(worldShadow(positionWorld))) as N;
}

/** Scene-wide aerial perspective. */
export function createFogNode(): N {
  return fog(hazeColor(viewDirWorld()), hazeAmount());
}

/**
 * Mountain-scale shadows. A shadow map cannot cover a whole valley at useful resolution, so
 * the terrain's own shadow is ray-marched through the height field into a texture each time
 * the light moves. This is what leaves the valley dark while the peaks still catch the sun.
 * The same picture carries, in its other two channels, the shade a forest gives itself (FOREST_SHADE).
 */
export class HorizonShadows {
  private target: THREE.RenderTarget;
  private quad: THREE.QuadMesh;
  private last = new THREE.Vector3();
  private dirty = true;

  constructor(world: World) {
    const data = new Uint16Array(REGION_RES * REGION_RES);
    const heights = regionHeights(world);
    // stored relative to 1000 m so half-float keeps sub-metre precision
    for (let k = 0; k < data.length; k++) data[k] = THREE.DataUtils.toHalfFloat(heights[k] - 1000);
    const heightTex = new THREE.DataTexture(data, REGION_RES, REGION_RES, THREE.RedFormat, THREE.HalfFloatType);
    heightTex.minFilter = heightTex.magFilter = THREE.LinearFilter;
    heightTex.wrapS = heightTex.wrapT = THREE.ClampToEdgeWrapping;
    heightTex.colorSpace = THREE.NoColorSpace;
    heightTex.needsUpdate = true;
    regionTex.value = heightTex;

    this.target = new THREE.RenderTarget(SHADOW_RES, SHADOW_RES, { depthBuffer: false });
    this.target.texture.minFilter = this.target.texture.magFilter = THREE.LinearFilter;
    this.target.texture.generateMipmaps = false;
    horizonTex.value = this.target.texture;

    const mat = new THREE.NodeMaterial();
    mat.fragmentNode = Fn(() => {
      const st: N = uv();
      const H = (c: N) => texture(heightTex, c).level(float(0)).r;
      const flat: N = normalize(U.lightDir.xz.add(vec2(1e-5, 0)));
      const rise: N = U.lightDir.y.div(max(length(U.lightDir.xz), 1e-4));
      const h0: N = H(st).add(3.0);
      const res: N = float(1).toVar();
      const t: N = float(18).toVar();
      Loop(46, () => {
        const c = st.add(flat.mul(t.div(REGION)));
        const clear = h0.add(t.mul(rise)).sub(H(c));
        // penumbra widens with distance, like a real sun's
        res.assign(min(res, clear.div(t.mul(0.045))));
        t.mulAssign(1.15);
      });
      const s = smoothstep(0.0, 1.0, res.clamp(0, 1));
      // the forest's own shade (FOREST_SHADE): by the sine of the sun's height above the slope, the slope read off the height map
      const px = 1 / REGION_RES;
      const fall: N = vec3(H(st.sub(vec2(px, 0))).sub(H(st.add(vec2(px, 0)))), (2 * REGION) / REGION_RES, H(st.sub(vec2(0, px))).sub(H(st.add(vec2(0, px)))));
      const above: N = dot(normalize(fall), U.lightDir);
      const share = (c: { low: number; high: number; from: number; to: number }): N => mix(float(c.low), float(c.high), smoothstep(c.from, c.to, above));
      return vec4(s, share(FOREST_SHADE.crowns), share(FOREST_SHADE.floor), 1);
    })();
    this.quad = new THREE.QuadMesh(mat);
  }

  /** Re-bake if the key light has moved. Call once per frame before rendering. */
  update(renderer: THREE.WebGPURenderer, lightDir: THREE.Vector3): void {
    if (!this.dirty && this.last.distanceToSquared(lightDir) < 4e-6) return;
    this.last.copy(lightDir);
    this.dirty = false;
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(this.target);
    this.quad.render(renderer);
    renderer.setRenderTarget(prev);
  }
}
