/**
 * Droplet-based hydraulic erosion. `map` holds heights in cell units (height / cell size)
 * and is modified in place. Each droplet runs downhill, picking up sediment on steep
 * ground and dropping it where it slows, which carves gullies and builds fans.
 *
 * The method is that of Hans Theobald Beyer's thesis "Implementation of a method for hydraulic
 * erosion" (2015), and this follows Sebastian Lague's implementation of it step by step
 * (https://github.com/SebLague/Hydraulic-Erosion, Copyright (c) 2019 Sebastian Lague, the MIT
 * License: its text is in public/credits.txt).
 */
export function erode(map: Float32Array, n: number, droplets: number, rnd: () => number): void {
  const inertia = 0.06;
  const capacityFactor = 2.4;
  const minCapacity = 0.008;
  const erodeSpeed = 0.2;
  const depositSpeed = 0.3;
  const evaporate = 0.018;
  const gravity = 4;
  const maxLife = 46;
  const radius = 3;

  // Erosion brush: offsets and weights within the radius.
  const offs: number[] = [];
  const wts: number[] = [];
  let wsum = 0;
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const d = Math.hypot(dx, dy);
      if (d < radius) {
        offs.push(dx, dy);
        wts.push(1 - d / radius);
        wsum += 1 - d / radius;
      }
    }
  }
  for (let i = 0; i < wts.length; i++) wts[i] /= wsum;
  const brushCount = wts.length;

  for (let it = 0; it < droplets; it++) {
    let px = rnd() * (n - 1);
    let py = rnd() * (n - 1);
    let dx = 0;
    let dy = 0;
    let speed = 1;
    let water = 1;
    let sediment = 0;

    for (let life = 0; life < maxLife; life++) {
      const nx = px | 0;
      const ny = py | 0;
      const ox = px - nx;
      const oy = py - ny;
      const idx = ny * n + nx;
      const hNW = map[idx];
      const hNE = map[idx + 1];
      const hSW = map[idx + n];
      const hSE = map[idx + n + 1];
      const gx = (hNE - hNW) * (1 - oy) + (hSE - hSW) * oy;
      const gy = (hSW - hNW) * (1 - ox) + (hSE - hNE) * ox;
      const h = hNW * (1 - ox) * (1 - oy) + hNE * ox * (1 - oy) + hSW * (1 - ox) * oy + hSE * ox * oy;

      dx = dx * inertia - gx * (1 - inertia);
      dy = dy * inertia - gy * (1 - inertia);
      const len = Math.hypot(dx, dy);
      if (len === 0) break;
      dx /= len;
      dy /= len;
      px += dx;
      py += dy;
      if (px < 1 || px >= n - 2 || py < 1 || py >= n - 2) break;

      const mx = px | 0;
      const my = py | 0;
      const qx = px - mx;
      const qy = py - my;
      const j = my * n + mx;
      const newH = map[j] * (1 - qx) * (1 - qy) + map[j + 1] * qx * (1 - qy) + map[j + n] * (1 - qx) * qy + map[j + n + 1] * qx * qy;
      const dH = newH - h;

      const capacity = Math.max(-dH * speed * water * capacityFactor, minCapacity);
      if (sediment > capacity || dH > 0) {
        const deposit = dH > 0 ? Math.min(dH, sediment) : (sediment - capacity) * depositSpeed;
        sediment -= deposit;
        map[idx] += deposit * (1 - ox) * (1 - oy);
        map[idx + 1] += deposit * ox * (1 - oy);
        map[idx + n] += deposit * (1 - ox) * oy;
        map[idx + n + 1] += deposit * ox * oy;
      } else {
        const amount = Math.min((capacity - sediment) * erodeSpeed, -dH);
        for (let b = 0; b < brushCount; b++) {
          const bx = nx + offs[b * 2];
          const by = ny + offs[b * 2 + 1];
          if (bx < 0 || bx >= n || by < 0 || by >= n) continue;
          const delta = amount * wts[b];
          map[by * n + bx] -= delta;
          sediment += delta;
        }
      }
      speed = Math.sqrt(Math.max(0, speed * speed + dH * gravity));
      water *= 1 - evaporate;
    }
  }
}

/**
 * Thermal relaxation: wherever a cell stands higher above a neighbour than the local talus
 * angle allows, material slides down. `talus(h)` returns the steepest stable slope (tan) at height h;
 * `scale`, if given, multiplies it cell by cell.
 */
export function relaxSlopes(map: Float32Array, n: number, cell: number, iterations: number, talus: (h: number) => number, scale?: Float32Array): void {
  const delta = new Float32Array(n * n);
  const nb = [1, 0, -1, 0, 0, 1, 0, -1];
  for (let it = 0; it < iterations; it++) {
    delta.fill(0);
    for (let j = 1; j < n - 1; j++) {
      for (let i = 1; i < n - 1; i++) {
        const k = j * n + i;
        const h = map[k];
        const limit = talus(h) * cell * (scale ? scale[k] : 1);
        for (let q = 0; q < 8; q += 2) {
          const k2 = k + nb[q] + nb[q + 1] * n;
          const diff = h - map[k2];
          if (diff > limit) {
            const move = (diff - limit) * 0.2;
            delta[k] -= move;
            delta[k2] += move;
          }
        }
      }
    }
    for (let k = 0; k < map.length; k++) map[k] += delta[k];
  }
}
