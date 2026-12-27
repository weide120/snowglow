/**
 * A measuring probe for the running game. For the dev page only: nothing in the game loads it.
 *
 * In the page (dev server, a tab opened with `save=0&res=fixed&speed=0`):
 *
 *   const P = (await import('/tools/perf/probe.js')).default();
 *   P.stop();                       // the game's own loop off: the probe runs the frames
 *   await P.passes();               // where one frame goes on the graphics card, pass by pass
 *   await P.ab((on) => { game.tune.farGround = on; });   // the same view with a saving on and off, turn about
 *   await P.same((on) => { game.tune.farGround = on; }); // and whether the picture is the same, pixel by pixel
 *   P.go();                         // the game's loop back on
 *
 * Times are the graphics card's own (timestamp queries), one per render pass. A pass is charged from
 * the end of the pass before it to its own end: on a tile-based card the start of a pass is stamped
 * early, so ends are what can be trusted. Readings drift with the heat of the machine: compare a
 * saving on and off in turns (`ab`), never one reading with another taken minutes apart.
 */
export default function probe(g = window.game) {
  if (window.__probe) return window.__probe;
  const r = g.renderer;
  const T = g.THREE;
  const b = r.backend;
  const anim = r._animation;
  const loop = anim._animationLoop;
  const med = (xs) => {
    const s = xs.slice().sort((p, q) => p - q);
    return s.length ? s[Math.floor(s.length / 2)] : 0;
  };
  const wait = (ms) => new Promise((res) => setTimeout(res, ms));
  const P = { log: null, rt: null };
  window.__probe = P;

  /** The game's own loop off and on. */
  P.stop = () => r.setAnimationLoop(null);
  P.go = () => r.setAnimationLoop(loop);

  // one timer for each render pass, while a frame is being measured
  const begin0 = b.beginRender.bind(b);
  b.beginRender = (ctx) => {
    const log = P.log;
    if (!log) return begin0(ctx);
    const timer = b.beginTimer();
    const out = begin0(ctx);
    const rt = ctx.renderTarget;
    const e = { label: rt ? `${rt.width}x${rt.height}${rt.samples > 1 ? ` msaa${rt.samples}` : ''} ${rt.texture?.name ?? ''}`.trim() : 'canvas', w: rt ? rt.width : 0, h: rt ? rt.height : 0, samples: rt ? rt.samples : 0, start: null, end: null };
    log.push(e);
    e.done = Promise.resolve(b.endTimer(timer)).then((m) => {
      if (m && m.end !== null) {
        e.start = m.start;
        e.end = m.end;
      }
    });
    return out;
  };

  const size = new T.Vector2();
  /** One frame of the game into a picture of its own (never shown), timed. */
  P.frame = async (timed = true) => {
    r.getDrawingBufferSize(size);
    if (!P.rt || P.rt.width !== size.x || P.rt.height !== size.y) {
      if (P.rt) P.rt.dispose();
      P.rt = new T.RenderTarget(size.x, size.y, { depthBuffer: false });
    }
    const log = timed ? [] : null;
    const t0 = performance.now();
    anim.updateFrame();
    r.setRenderTarget(P.rt);
    P.log = log;
    try {
      loop();
    } finally {
      P.log = null;
      r.setRenderTarget(null);
    }
    const cpu = performance.now() - t0;
    const calls = r.info.render.drawCalls;
    const tris = r.info.render.triangles;
    if (!log) return { cpu, passes: [] };
    b.resolveTimestamps();
    await Promise.all(log.map((e) => e.done));
    const ok = log.filter((e) => e.end !== null).sort((p, q) => p.end - q.end);
    let prev = ok.length ? Math.min(...ok.map((e) => e.start)) : 0;
    const first = prev;
    for (const e of ok) {
      e.ms = e.end - prev;
      prev = e.end;
    }
    return { cpu, gpu: ok.length ? prev - first : 0, passes: ok, calls, tris };
  };

  const shadowSize = () => g.env.key.shadow.mapSize.x;
  const kind = (e) => {
    if (/ output$/.test(e.label) || (e.samples > 1 && e.w > 0)) return 'scene';
    if (e.w === e.h && e.w === shadowSize() && e.samples <= 1) return 'shadow';
    if (e.w === 1024 && e.h === 1024) return 'ridges';
    return 'post';
  };
  /** Medians over `n` frames after `warm` frames: the frame on the card, split into its parts, and the processor's share. */
  P.run = async (n = 12, warm = 4) => {
    const rows = [];
    for (let i = 0; i < n + warm; i++) {
      const f = await P.frame(true);
      if (i < warm) continue;
      const sum = { shadow: 0, scene: 0, post: 0, ridges: 0 };
      for (const e of f.passes) sum[kind(e)] += e.ms;
      rows.push({ cpu: f.cpu, gpu: f.gpu, ...sum, calls: f.calls, tris: f.tris });
    }
    const out = {};
    for (const k of ['cpu', 'gpu', 'shadow', 'scene', 'post', 'ridges', 'calls', 'tris']) out[k] = +med(rows.map((x) => x[k])).toFixed(k === 'calls' || k === 'tris' ? 0 : 2);
    return out;
  };
  /** Every pass of a frame, medians. */
  P.passes = async (n = 10, warm = 4) => {
    const frames = [];
    for (let i = 0; i < n + warm; i++) {
      const f = await P.frame(true);
      if (i >= warm) frames.push(f.passes);
    }
    const len = Math.min(...frames.map((f) => f.length));
    const lines = [];
    for (let j = 0; j < len; j++) lines.push(`${frames[0][j].label}: ${med(frames.map((f) => f[j].ms)).toFixed(2)}`);
    return lines.join('\n');
  };
  /**
   * The same view with something on and off, turn about, so that the heat of the machine falls on
   * both alike. `set(true)` switches it on. Returns the medians of each and what is saved.
   */
  P.ab = async (set, rounds = 4, n = 8, settle = 3) => {
    const on = [];
    const off = [];
    for (let k = 0; k < rounds; k++) {
      for (const state of k % 2 ? [false, true] : [true, false]) {
        set(state);
        for (let i = 0; i < settle; i++) await P.frame(false);
        (state ? on : off).push(await P.run(n, 2));
      }
    }
    set(true);
    const pick = (list, key) => +med(list.map((x) => x[key])).toFixed(2);
    const keys = ['gpu', 'scene', 'shadow', 'post', 'cpu', 'calls', 'tris'];
    const line = (list) => keys.map((k) => `${k} ${pick(list, k)}`).join(' | ');
    return `on:  ${line(on)}\noff: ${line(off)}\nsaved: ${keys.map((k) => `${k} ${(pick(off, k) - pick(on, k)).toFixed(k === 'calls' || k === 'tris' ? 0 : 2)}`).join(' | ')}`;
  };

  // ---- the picture itself -------------------------------------------------------------------
  const now0 = performance.now.bind(performance);
  let frozen = null;
  /** Stop the clock the game and the shaders read, so that two pictures show the same instant. */
  P.freeze = () => {
    if (frozen !== null) return;
    frozen = now0();
    performance.now = () => frozen;
    anim.updateFrame();
    loop();
  };
  P.thaw = () => {
    if (frozen === null) return;
    performance.now = now0;
    frozen = null;
  };
  const scratch = document.createElement('canvas');
  /** The picture as it is shown, as bytes. The clock must be frozen. */
  P.shot = () => {
    anim.updateFrame();
    loop();
    const c = r.domElement;
    scratch.width = c.width;
    scratch.height = c.height;
    const ctx = scratch.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(c, 0, 0);
    return ctx.getImageData(0, 0, c.width, c.height);
  };
  /** How two pictures differ: the mean and the largest step in a colour channel (of 255), and how many pixels moved by more than 2 and more than 8. */
  P.diff = (a, b2) => {
    const w = a.width;
    const h = a.height;
    const da = a.data;
    const db = b2.data;
    let sum = 0;
    let max = 0;
    let over2 = 0;
    let over8 = 0;
    const bands = [0, 0, 0];
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const k = (y * w + x) * 4;
        const d = Math.max(Math.abs(da[k] - db[k]), Math.abs(da[k + 1] - db[k + 1]), Math.abs(da[k + 2] - db[k + 2]));
        sum += d;
        if (d > max) max = d;
        if (d > 2) over2++;
        if (d > 8) {
          over8++;
          bands[Math.min(2, Math.floor((y * 3) / h))]++;
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
    const n = w * h;
    return { mean: +(sum / n).toFixed(4), max, over2: +((over2 / n) * 100).toFixed(3), over8: +((over8 / n) * 100).toFixed(4), over8Top: bands[0], over8Middle: bands[1], over8Bottom: bands[2], box: x1 < 0 ? null : [x0, y0, x1, y1], bright: +(da.reduce((s, v, i) => (i % 4 === 1 ? s + v : s), 0) / n).toFixed(1) };
  };
  /**
   * Is the picture the same with something on and off? Freezes the clock, takes the picture twice
   * with it on (what two pictures of the same thing differ by: the floor), then with it off.
   */
  P.same = async (set, settle = 3) => {
    P.freeze();
    set(true);
    for (let i = 0; i < settle; i++) P.shot();
    const a1 = P.shot();
    const a2 = P.shot();
    set(false);
    for (let i = 0; i < settle; i++) P.shot();
    const off = P.shot();
    set(true);
    for (let i = 0; i < settle; i++) P.shot();
    P.thaw();
    await wait(0);
    P.last = { on: a1, off };
    return { floor: P.diff(a1, a2), onOff: P.diff(a1, off) };
  };
  /** Frames a second of the game's own loop, over `ms`. */
  P.fps = async (ms = 4000) => {
    const f0 = g.frames;
    const t0 = now0();
    await wait(ms);
    return +((g.frames - f0) / ((now0() - t0) / 1000)).toFixed(1);
  };
  return P;
}
