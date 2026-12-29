import * as THREE from 'three/webgpu';
import { Fn, attribute, color, dot, float, floor, fract, fwidth, hash, max, min, mix, modelWorldMatrix, normalWorld, normalize, positionLocal, positionWorld, reflect, smoothstep, step, texture, vec2, vec3, vec4 } from 'three/tsl';
import { applyWorldLighting } from './lighting';
import { SURF } from './meshBuilder';
import { noiseTexture } from './noiseTex';
import { N, U, floodLight, skyRadiance, viewDirWorld } from './shared';

/**
 * Shared material for buildings, lifts and other static props built with MeshBuilder.
 *
 * aData.x: snow weight (0..1 = surface snow by season, 2 = a snow volume that melts away)
 * aData.y: glow weight for windows and lamps
 * aSurf.xy: surface coordinates in metres, aSurf.z: surface kind (see SURF)
 *
 * Each surface kind gets a procedural pattern (boards, courses of stone, shingles...), its own
 * roughness, and for glass and metal a reflection of the sky, so props pick up the colour of the
 * light around them instead of sitting on the scene as flat-coloured boxes.
 */
export function createPropMaterial(): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial({ metalness: 0, roughness: 0.9 });
  const aColor: N = attribute('aColor', 'vec3');
  const aData: N = attribute('aData', 'vec2');
  const aSurf: N = attribute('aSurf', 'vec3');
  const uv: N = aSurf.xy;
  const kind: N = aSurf.z;
  const is = (k: number): N => step(k - 0.5, kind).mul(step(kind, k + 0.5));

  // Roofs and ledges hold their snow wherever it lies on the ground around them: all winter in a
  // good one, only up the mountain when the valley is green. Only the trees shed it.
  const lying = (y: N): N => smoothstep(U.snowLine.sub(40), U.snowLine.add(40), y);
  const cover: N = lying(positionWorld.y);
  const snowW: N = aData.x.clamp(0, 1).mul(step(aData.x, 1.5)).mul(cover);

  // snow volumes sink out of sight where it has thawed
  mat.positionNode = Fn(() => {
    const isVolume = step(1.5, aData.x);
    const y: N = modelWorldMatrix.mul(vec4(positionLocal, 1)).y;
    return positionLocal.sub(vec3(0, isVolume.mul(float(1).sub(lying(y))).mul(0.9), 0));
  })();
  // ...and once it has sunk most of the way it is not drawn at all: a roof is thinner than the
  // snow on it, and the sunken slab showed as a pale board under the eaves all summer
  mat.opacityNode = float(1).sub(step(1.5, aData.x).mul(step(cover, 0.3)));
  mat.alphaTest = 0.5;

  // Patterns dissolve into their average once a pixel is wider than the detail, so far-off
  // walls do not shimmer.
  const footprint: N = fwidth(uv.x).add(fwidth(uv.y));
  const sharp: N = float(1).sub(smoothstep(0.05, 0.22, footprint));
  const seam = (f: N, w: number): N => smoothstep(w, 0, min(f, float(1).sub(f)));

  /** Brightness multiplier for the surface pattern. */
  const pattern: N = Fn(() => {
    const n1 = texture(noiseTexture, uv.mul(0.09)).g;
    const out: N = float(1).toVar();

    // timber, along u (boards) or along v (planks): seams, a tone per board, grain, butt joints
    const timber = (run: N, alongCoord: N): N => {
      const id = floor(run);
      const f = fract(run);
      const tone = hash(id.add(17.3)).mul(0.17).add(0.9);
      const grain = texture(noiseTexture, vec2(alongCoord.mul(0.07), run.mul(0.31))).g.mul(0.22).add(0.89);
      const jf = fract(alongCoord.div(3.6).add(hash(id.add(3.1))));
      const lines = max(seam(f, 0.09), seam(jf, 0.006));
      return tone.mul(grain).mul(float(1).sub(lines.mul(0.4)));
    };
    out.assign(mix(out, mix(float(0.93), timber(uv.y.div(0.34), uv.x), sharp), is(SURF.boards)));
    out.assign(mix(out, mix(float(0.93), timber(uv.x.div(0.27), uv.y), sharp), is(SURF.planks)));

    // plaster: soft mottling
    out.assign(mix(out, n1.mul(0.12).add(0.93), is(SURF.plaster)));

    // stone: staggered courses with mortar, a tone per block
    const sRow = floor(uv.y.div(0.52));
    const sx = uv.x.div(0.88).add(hash(sRow.add(5.7)).mul(7.3));
    const mortar = max(seam(fract(sx), 0.07), seam(fract(uv.y.div(0.52)), 0.1));
    const block = hash(sRow.mul(31.7).add(floor(sx).mul(7.1))).mul(0.2).add(0.87);
    const stone = block.mul(float(1).sub(mortar.mul(0.3))).mul(n1.mul(0.14).add(0.92));
    out.assign(mix(out, mix(float(0.9), stone, sharp), is(SURF.stone)));

    // roof: overlapping courses of shingles, each lighter toward its exposed edge
    const rRun = uv.y.div(0.5);
    const rId = floor(rRun);
    const rx = uv.x.div(0.62).add(rId.mul(0.5));
    const shingle = mix(float(1.08), float(0.7), fract(rRun))
      .mul(hash(rId.mul(13.1).add(floor(rx).mul(3.7))).mul(0.22).add(0.89))
      .mul(float(1).sub(seam(fract(rx), 0.05).mul(0.3)));
    out.assign(mix(out, mix(float(0.9), shingle, sharp), is(SURF.roof)));

    // metal: faint streaks; concrete: blotches and formwork lines
    out.assign(mix(out, n1.mul(0.07).add(0.965), is(SURF.paint)));
    out.assign(mix(out, texture(noiseTexture, vec2(uv.x.mul(0.6), uv.y.mul(0.05))).g.mul(0.16).add(0.92), is(SURF.steel)));
    const form = seam(fract(uv.y.div(1.25)), 0.012).mul(sharp);
    out.assign(mix(out, texture(noiseTexture, uv.mul(0.045)).r.mul(0.2).add(0.88).mul(float(1).sub(form.mul(0.18))), is(SURF.concrete)));
    return out;
  })();

  mat.colorNode = Fn(() => mix(aColor.mul(mix(pattern, float(1), step(1.5, aData.x))), color('#f4f8fd'), snowW))();

  mat.roughnessNode = Fn(() => {
    const r: N = float(0.9).toVar();
    r.assign(mix(r, float(0.8), is(SURF.boards).add(is(SURF.planks))));
    r.assign(mix(r, float(0.96), is(SURF.plaster).add(is(SURF.stone)).add(is(SURF.concrete))));
    r.assign(mix(r, float(0.72), is(SURF.roof)));
    r.assign(mix(r, float(0.38), is(SURF.paint)));
    r.assign(mix(r, float(0.34), is(SURF.steel)));
    r.assign(mix(r, float(0.1), is(SURF.glass).add(is(SURF.water))));
    return mix(r, float(0.92), snowW);
  })();

  mat.metalnessNode = Fn(() => is(SURF.steel).mul(0.7).add(is(SURF.paint).mul(0.2)).mul(float(1).sub(snowW)))();

  mat.emissiveNode = Fn(() => {
    // lit windows and lamps after dusk
    const lamp = vec3(1.0, 0.6, 0.24).mul(aData.y).mul(U.lamps).mul(3);

    // What glass and metal mirror: the sky above, the snow or meadow below. This is what makes a
    // window flash orange at sunset or a tower catch the blue of the sky.
    const view: N = viewDirWorld();
    const refl: N = reflect(view, normalWorld);
    const sky = skyRadiance(normalize(vec3(refl.x, max(refl.y, 0.03), refl.z)));
    const groundTint = mix(vec3(0.86, 0.9, 0.98), vec3(0.2, 0.34, 0.12), U.season);
    const ground = U.ambient.mul(0.5).add(U.sunColor.mul(max(U.lightDir.y, 0)).mul(0.2)).mul(groundTint);
    const env = mix(ground, sky, smoothstep(-0.12, 0.1, refl.y));
    const fres = float(1).sub(max(dot(view.negate(), normalWorld), 0)).pow(5);
    const glass = is(SURF.glass).add(is(SURF.water)).mul(fres.mul(0.85).add(0.045));
    const paint = is(SURF.paint).mul(fres.mul(0.55).add(0.035));
    const steel = is(SURF.steel).mul(0.42);
    const mirror = env.mul(glass.add(paint)).add(env.mul(aColor).mul(steel));
    // marker poles, pylons and huts beside a floodlit run catch its light
    const lit = mix(aColor, vec3(0.95, 0.97, 1.0), snowW).mul(floodLight()).mul(normalWorld.y.mul(0.3).add(0.7));
    // pools and rinks are lit from below once it is dark
    const pool = aColor.mul(is(SURF.water)).mul(U.lamps).mul(0.25);
    return lamp.add(mirror.mul(float(1).sub(snowW))).add(lit).add(pool);
  })();

  applyWorldLighting(mat);
  return mat;
}
