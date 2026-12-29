import * as THREE from 'three/webgpu';
import {
  Fn,
  Loop,
  dot,
  exp,
  float,
  interleavedGradientNoise,
  length,
  pass,
  perspectiveDepthToViewZ,
  renderOutput,
  rtt,
  saturation,
  screenCoordinate,
  screenSize,
  screenUV,
  smoothstep,
  step,
  uniform,
  vec2,
  vec4,
} from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { N, U } from './shared';
import { tune } from './tune';

export interface PipelineOptions {
  tone: string;
  bloom: boolean;
  ao: boolean;
  /** samples per pixel for sun shafts, 0 to switch them off */
  shafts: number;
}

export interface Pipeline {
  pipeline: THREE.RenderPipeline;
  render(): void;
  saturation: N;
  contrast: N;
  shaftStrength: N;
}

const TONE: Record<string, THREE.ToneMapping> = {
  agx: THREE.AgXToneMapping,
  aces: THREE.ACESFilmicToneMapping,
  neutral: THREE.NeutralToneMapping,
};

/** HDR scene -> ambient occlusion -> bloom -> tone map -> colour grade. */
export function createPipeline(renderer: THREE.WebGPURenderer, scene: THREE.Scene, camera: THREE.Camera, o: PipelineOptions): Pipeline {
  const pipeline = new THREE.RenderPipeline(renderer);
  const scenePass = pass(scene, camera);
  // (only the merged picture is read afterwards. Decided here, once: the samples' texture is then made as one
  // that is never kept, and the renderer cannot change its mind about such a texture later)
  (scenePass as N).renderTarget.storeMultisampledColorBuffer = !tune.leanStore;
  let hdr: N;
  // The scene's depth has four samples a point where its edges are smoothed, and the after-effects read the
  // first of them some hundred times a point between them. They read a copy of that first sample instead,
  // taken once a frame: the same numbers from a quarter of the memory. (Decided here, once, like the above.)
  const depthMs: N = scenePass.getTextureNode('depth');
  const copied = tune.depthCopy && o.ao && renderer.samples > 0 && (renderer.backend as N).isWebGPUBackend === true;
  const depthOne: N = copied
    ? rtt(vec4(depthMs.sample(screenUV).r, 0, 0, 1), null as N, null as N, { type: THREE.FloatType, format: THREE.RedFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false, generateMipmaps: false } as N)
    : depthMs;
  const uAoNear = uniform(1);
  const uAoFar = uniform(60000);

  if (o.ao) {
    // Ambient occlusion at half resolution, with normals rebuilt from depth so the scene needs
    // no second render target. A small depth-aware blur hides the sampling pattern.
    const color: N = scenePass.getTextureNode('output');
    const depth: N = depthOne;
    const aoPass: N = (ao as N)(depth, null, camera);
    aoPass.resolutionScale = 0.5;
    aoPass.radius.value = 7;
    aoPass.thickness.value = 1.5;
    aoPass.distanceExponent.value = 1.4;
    aoPass.samples.value = 8;
    const aoTex: N = aoPass.getTextureNode();
    const smoothAO: N = Fn(() => {
      const texel: N = vec2(2).div(screenSize); // one half-resolution texel
      const zHere: N = perspectiveDepthToViewZ(depth.sample(screenUV).r, uAoNear, uAoFar);
      const sum: N = float(0).toVar();
      const weight: N = float(0).toVar();
      for (let y = -1; y <= 1; y++) {
        for (let x = -1; x <= 1; x++) {
          const uv: N = screenUV.add(texel.mul(vec2(x * 1.5, y * 1.5)));
          const z: N = perspectiveDepthToViewZ(depth.sample(uv).r, uAoNear, uAoFar);
          // ignore taps that landed on something much nearer or farther
          const w: N = float(1).div(float(1).add(z.sub(zHere).abs().div(zHere.abs().mul(0.01).add(0.5))));
          sum.addAssign(aoTex.sample(uv).r.mul(w));
          weight.addAssign(w);
        }
      }
      return sum.div(weight);
    })();
    // keep occlusion gentle: it should ground objects, not dirty the snow
    hdr = color.mul(smoothAO.mul(0.75).add(0.25));
  } else {
    hdr = scenePass.getTextureNode('output');
  }

  // Sun shafts: march each pixel toward the sun on screen and count how much open sky near the
  // sun it can see. Trees, ridges and buildings in the way cut the glow into streaks.
  const uSunUV = uniform(new THREE.Vector2(0.5, 0.3));
  const uShaft = uniform(0);
  const uShaftStrength = uniform(0.22);
  const uAspect = uniform(1);
  const uNear = uniform(1);
  const uFar = uniform(60000);
  /** the march toward the sun, as a picture worked out each frame it is needed */
  let raysPass: N = null;
  if (o.shafts > 0) {
    const depthTex: N = depthOne;
    const rays: N = Fn(() => {
      const delta: N = uSunUV.sub(screenUV).div(o.shafts);
      const pos: N = screenUV.add(delta.mul(interleavedGradientNoise(screenCoordinate))).toVar();
      const acc: N = float(0).toVar();
      const w: N = float(1).toVar();
      Loop(o.shafts, () => {
        pos.addAssign(delta);
        const viewZ: N = perspectiveDepthToViewZ(depthTex.sample(pos).r, uNear, uFar);
        const sky: N = step(viewZ, -45000);
        const q: N = pos.sub(uSunUV).mul(vec2(uAspect, 1));
        acc.addAssign(sky.mul(exp(dot(q, q).mul(-20))).mul(w));
        w.mulAssign(0.965);
      });
      return vec4(acc.div(o.shafts), 0, 0, 1);
    })();
    // shafts are soft, so they are marched at quarter resolution and stretched back up
    const raysTex: N = rtt(rays, null as N, null as N, { resolutionScale: 0.25 } as N);
    raysPass = raysTex;
    // four taps a low-res texel apart average away the sampling jitter
    const t: N = vec2(4.4).div(screenSize);
    const soft: N = raysTex
      .sample(screenUV.add(t))
      .r.add(raysTex.sample(screenUV.sub(t)).r)
      .add(raysTex.sample(screenUV.add(vec2(t.x, t.y.negate()))).r)
      .add(raysTex.sample(screenUV.add(vec2(t.x.negate(), t.y))).r)
      .mul(0.25);
    hdr = hdr.add(U.sunColor.mul(soft).mul(uShaft).mul(uShaftStrength));
  }

  if (o.bloom) hdr = hdr.add(bloom(hdr, 0.22, 0.8, 1.0));

  pipeline.outputColorTransform = false;
  const ldr: N = renderOutput(hdr, TONE[o.tone] ?? THREE.AgXToneMapping, THREE.SRGBColorSpace);

  const uSat = uniform(1.3);
  const uContrast = uniform(1.1);
  const graded: N = saturation(ldr.rgb, uSat).sub(0.5).mul(uContrast).add(0.5);
  // gentle vignette draws the eye in
  const vig = float(1).sub(smoothstep(0.5, 1.15, length(screenUV.sub(0.5)).mul(1.55)).mul(0.2));
  pipeline.outputNode = vec4(graded.mul(vig).clamp(0, 1), 1);

  const sunPoint = new THREE.Vector3();
  const forward = new THREE.Vector3();
  const render = () => {
    uAoNear.value = (camera as THREE.PerspectiveCamera).near;
    uAoFar.value = (camera as THREE.PerspectiveCamera).far;
    if (o.shafts > 0) {
      const cam = camera as THREE.PerspectiveCamera;
      const sunDir = U.sunDir.value as THREE.Vector3;
      cam.getWorldDirection(forward);
      const facing = forward.dot(sunDir);
      // only when the sun is in front of the camera, fading out as it leaves the view
      uShaft.value = Math.min(1, Math.max(0, (facing - 0.15) / 0.45));
      if (facing > 0.05) {
        sunPoint.copy(sunDir).multiplyScalar(1e5).add(cam.position).project(cam);
        uSunUV.value.set(sunPoint.x * 0.5 + 0.5, 0.5 - sunPoint.y * 0.5);
      }
      uAspect.value = cam.aspect;
      uNear.value = cam.near;
      uFar.value = cam.far;
      // With the sun behind the eye, or no sun, the shafts are added at a strength of nothing: they are then not marched.
      const sun = U.sunColor.value as THREE.Color;
      if (raysPass) raysPass.autoUpdate = !tune.shaftSkip || (uShaft.value > 0 && sun.r + sun.g + sun.b > 1e-6);
    }
    pipeline.render();
  };
  return { pipeline, render, saturation: uSat, contrast: uContrast, shaftStrength: uShaftStrength };
}
