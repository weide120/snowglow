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
 * Times are the graphics card's own (timestamp queries), one per render pass. Frames are sent one
 * straight after the other and a frame is timed from the end of the frame before it to its own end:
 * what a frame takes when the card is the limit. A probe that waits for the card after every frame
 * lets it idle, and the wait is charged to whichever pass comes next (this one did so until
 * 2026-12-29 and showed edge smoothing as two thirds of a frame; it is an eighth). The card also
 * overlaps passes: the next frame's shadow map is drawn while this frame's last passes finish. So
 * the split by pass is a guide, and the number to trust is the whole frame, compared between two
 * states taken in turns (`ab`, `turns`): readings drift with the heat of the machine and with
 * anything else that uses the card, so never compare with a reading taken minutes apart.
 *
 *   await P.turns([{ name: 'as it is', set() {} }, { name: 'without', set() { ... } }]);   // several states in turns
 *   await P.flat();                 // ms a frame sent as fast as they can be, no timers at all
 *   await P.bytes();                // bytes of buffers sent to the card a frame
 *   P.part(game.forest.group, false);   // a part of the scene taken out (true: put back)
 *   const p = await P.second({ ao: false });   // the frame through a pipeline built otherwise
 *
 * Two savings are read when the after-effects are built (`leanStore`, `depthCopy`): to compare them,
 * set `game.tune.depthCopy = false`, build a second pipeline, set it back, build another, and take the
 * two in turns with `use()`. tools/perf/frame.js is a steps file for the driver: what a frame costs.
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
  const idle = () => (b.device ? b.device.queue.onSubmittedWorkDone() : wait(30));
  /** One frame of the game into a picture of its own (never shown); returns the script's time for it. */
  const one = (log = null) => {
    r.getDrawingBufferSize(size);
    if (!P.rt || P.rt.width !== size.x || P.rt.height !== size.y) {
      if (P.rt) P.rt.dispose();
      P.rt = new T.RenderTarget(size.x, size.y, { depthBuffer: false });
    }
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
    return performance.now() - t0;
  };
  P.one = one;
  /** (kept for older steps) one frame, untimed */
  P.frame = async () => ({ cpu: one(null), passes: [] });

  const kind = (e) => {
    if (/ output$/.test(e.label) || (e.samples > 1 && e.w > 0)) return 'scene';
    if (e.w === e.h && e.w >= 2048 && e.samples <= 1) return 'shadow';
    if (e.w === 1024 && e.h === 1024) return 'ridges';
    return 'post';
  };
  /**
   * `frames` frames one straight after the other, after `lead` untimed ones. A row for each but the
   * first: the frame from the end of the one before to its own end, split by pass in the same way.
   */
  P.batch = async (frames = 7, lead = 3) => {
    for (let i = 0; i < lead; i++) one(null);
    const logs = [];
    const cpus = [];
    for (let i = 0; i < frames; i++) {
      const log = [];
      cpus.push(one(log));
      logs.push(log);
    }
    const calls = r.info.render.drawCalls;
    const tris = r.info.render.triangles;
    b.resolveTimestamps();
    await Promise.all(logs.flat().map((e) => e.done));
    const rows = [];
    let prev = null;
    for (let k = 0; k < logs.length; k++) {
      const ok = logs[k].filter((e) => e.end !== null).sort((p, q) => p.end - q.end);
      if (!ok.length) {
        prev = null;
        continue;
      }
      const last = ok[ok.length - 1].end;
      if (prev !== null) {
        const row = { gpu: last - prev, cpu: cpus[k], shadow: 0, scene: 0, post: 0, ridges: 0, calls, tris, passes: ok };
        let at = prev;
        for (const e of ok) {
          e.ms = e.end - at;
          row[kind(e)] += e.ms;
          at = e.end;
        }
        rows.push(row);
      }
      prev = last;
    }
    return rows;
  };
  const KEYS = ['gpu', 'scene', 'shadow', 'post', 'cpu', 'calls', 'tris'];
  const sum = (rows) => {
    const out = {};
    for (const k of [...KEYS, 'ridges']) out[k] = +med(rows.map((x) => x[k])).toFixed(k === 'calls' || k === 'tris' ? 0 : 2);
    out.least = rows.length ? +Math.min(...rows.map((x) => x.gpu)).toFixed(2) : 0;
    return out;
  };
  /** Medians over about `n` frames sent back to back: the frame on the card, split into its parts, and the script's share. */
  P.run = async (n = 12) => {
    const rows = [];
    while (rows.length < n) rows.push(...(await P.batch(7)));
    return sum(rows);
  };
  /** Every pass of a frame, medians (see the note above on how far the split can be trusted). */
  P.passes = async (n = 10) => {
    const rows = await P.batch(n + 1);
    const len = Math.min(...rows.map((x) => x.passes.length));
    const lines = [];
    for (let j = 0; j < len; j++) lines.push(`${rows[0].passes[j].label}: ${med(rows.map((x) => x.passes[j].ms)).toFixed(2)}`);
    return lines.join('\n');
  };
  /**
   * Several states of one view in turns, so that drift falls on all alike. Each is `{ name, set() }`;
   * the first is the usual one and is put back at the end. Returns a line of medians for each.
   */
  P.turns = async (list, rounds = 3, settle = 5, frames = 7) => {
    const acc = list.map(() => []);
    for (let k = 0; k < rounds; k++) {
      const order = list.map((_, i) => i);
      if (k % 2) order.reverse();
      for (const i of order) {
        list[i].set();
        for (let s = 0; s < settle; s++) one(null);
        await idle();
        acc[i].push(...(await P.batch(frames)));
      }
    }
    list[0].set();
    for (let s = 0; s < settle; s++) one(null);
    await idle();
    return list.map((c, i) => ({ name: c.name, ...sum(acc[i]) }));
  };
  const line = (o) => KEYS.map((k) => `${k} ${o[k]}`).join(' | ');
  P.show = (rows) => rows.map((o) => `${o.name}: ${line(o)} | least ${o.least}`).join('\n');
  /** The same view with a saving on and off, in turns. `set(true)` switches it on. */
  P.ab = async (set, rounds = 3, _n = 8, settle = 5) => {
    const [on, off] = await P.turns([{ name: 'on', set: () => set(true) }, { name: 'off', set: () => set(false) }], rounds, settle);
    return `on:  ${line(on)}\noff: ${line(off)}\nsaved: ${KEYS.map((k) => `${k} ${(off[k] - on[k]).toFixed(k === 'calls' || k === 'tris' ? 0 : 2)}`).join(' | ')}`;
  };
  /** Milliseconds a frame when they are sent as fast as the page can send them, with no timer at all. */
  P.flat = async (n = 16) => {
    for (let i = 0; i < 3; i++) one(null);
    await idle();
    const t0 = performance.now();
    for (let i = 0; i < n; i++) one(null);
    await idle();
    return +((performance.now() - t0) / n).toFixed(2);
  };
  /** Bytes of buffers sent to the card a frame (vertex and instance data, uniforms), over `n` frames. */
  P.bytes = async (n = 20) => {
    const q = b.device.queue;
    const w0 = q.writeBuffer;
    let total = 0;
    q.writeBuffer = function (buffer, at, data, from, length) {
      const each = data.BYTES_PER_ELEMENT ?? 1;
      total += length !== undefined ? length * each : data.byteLength - (from ?? 0) * each;
      return w0.apply(this, arguments);
    };
    try {
      for (let i = 0; i < n; i++) one(null);
    } finally {
      q.writeBuffer = w0;
    }
    await idle();
    return Math.round(total / n);
  };
  /** A part of the scene taken out and put back (the game's own loop writes `visible` on some of them). */
  P.part = (c, on) => {
    const ch = g.scene.children;
    if (on) {
      if (c.parent !== g.scene) {
        ch.splice(Math.min(c.__at ?? ch.length, ch.length), 0, c);
        c.parent = g.scene;
      }
    } else {
      const at = ch.indexOf(c);
      if (at >= 0) {
        c.__at = at;
        ch.splice(at, 1);
        c.parent = null;
      }
    }
  };
  /**
   * The frame through a second pipeline, built with other options (`{ ao, bloom, shafts, tone }`) or
   * without edge smoothing (`samples: 0`). Returns `{ use(), back() }`: `use()` draws through it,
   * `back()` through the game's own. (The sample count of a pipeline cannot be changed once it has
   * drawn: its after-effects are bound to the depth's kind.)
   */
  P.second = async (o = {}) => {
    const { createPipeline } = await import('/src/render/post.ts');
    const own = g.post.render;
    const samples = o.samples ?? r._samples;
    const was = r._samples;
    r._samples = samples;
    const alt = createPipeline(r, g.scene, g.camera, { tone: 'agx', bloom: true, ao: true, shafts: 32, ...o });
    g.post.render = alt.render;
    for (let i = 0; i < 12; i++) one(null);
    r._samples = was;
    g.post.render = own;
    await idle();
    return { use: () => { r._samples = samples; g.post.render = alt.render; }, back: () => { r._samples = was; g.post.render = own; } };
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
