import * as THREE from 'three/webgpu';
import { hash2 } from '../core/rng';

/** Periodic value noise, smooth-interpolated, tiling every `period` lattice cells. */
function tileNoise(x: number, y: number, period: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const w = (a: number) => ((a % period) + period) % period;
  const a = hash2(w(ix), w(iy), seed);
  const b = hash2(w(ix + 1), w(iy), seed);
  const c = hash2(w(ix), w(iy + 1), seed);
  const d = hash2(w(ix + 1), w(iy + 1), seed);
  return (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy;
}

function tileFbm(u: number, v: number, base: number, octaves: number, seed: number): number {
  let amp = 0.5;
  let sum = 0;
  let norm = 0;
  let period = base;
  for (let o = 0; o < octaves; o++) {
    sum += amp * tileNoise(u * period, v * period, period, seed + o * 17);
    norm += amp;
    amp *= 0.5;
    period *= 2;
  }
  return sum / norm;
}

/**
 * Tiling RGBA noise for shaders. R: broad blobs, G: medium, B: fine grain, A: per-texel white noise.
 * All channels are stretched to use the full 0..1 range.
 */
export function makeNoiseTexture(size = 256): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const ch = [new Float32Array(size * size), new Float32Array(size * size), new Float32Array(size * size)];
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const u = i / size;
      const v = j / size;
      const k = j * size + i;
      ch[0][k] = tileFbm(u, v, 4, 5, 11);
      ch[1][k] = tileFbm(u, v, 8, 4, 53);
      ch[2][k] = tileFbm(u, v, 32, 3, 97);
    }
  }
  for (let c = 0; c < 3; c++) {
    let lo = Infinity;
    let hi = -Infinity;
    for (const v of ch[c]) {
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    for (let k = 0; k < size * size; k++) data[k * 4 + c] = Math.round(((ch[c][k] - lo) / (hi - lo)) * 255);
  }
  for (let k = 0; k < size * size; k++) data[k * 4 + 3] = Math.floor(hash2(k % size, (k / size) | 0, 5) * 256);
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export const noiseTexture = makeNoiseTexture();
