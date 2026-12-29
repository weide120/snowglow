// Steps for tools/perf/drive.cjs: what a frame costs. The starter resort with a morning's visitors on
// it, from five views: the whole frame on the graphics card with its parts and the script's share,
// every pass of it, the buffers sent, and the game's own loop. With the dev server running:
//   node_modules/.bin/electron tools/perf/drive.cjs "http://localhost:5273/?seed=7&save=0&speed=0&time=10&res=fixed" tools/perf/frame.js <outDir>
// Readings swing with the heat of the machine and with whatever else is using the graphics card: close
// other things that draw, and compare two states in turns (tools/perf/probe.js: `turns`, `ab`), not
// with a reading taken at another time.
//// load
const t0 = performance.now();
while (!(window.game && window.game.frames > 5) && performance.now() - t0 < 60000) await new Promise((r) => setTimeout(r, 100));
const g = window.game;
window.g = g;
window.wait = (ms) => new Promise((r) => setTimeout(r, ms));
const loaded = Math.round(performance.now() - t0);
document.querySelector('#hud-panel .x')?.click();
// a morning's visitors: the clock fast for a while, then stopped
g.clock.speed = 4;
await wait(9000);
g.clock.speed = 0;
await wait(400);
const H = (x, z) => g.world.heightAt(x, z);
const l = g.resort.lifts[0];
const ux = (l.top.x - l.base.x) / l.length, uz = (l.top.z - l.base.z) / l.length;
const along = (d) => [l.base.x + ux * d, l.base.z + uz * d];
window.__views = {
  // beside the first lift's valley station, looking up the line
  close: () => { const [x, z] = along(-60), [tx, tz] = along(120); g.setView(x - uz * 25, H(l.base.x, l.base.z) + 28, z + ux * 25, tx, H(tx, tz) + 6, tz); },
  mid: () => { const [x, z] = along(-220), [tx, tz] = along(200); g.setView(x - uz * 60, H(l.base.x, l.base.z) + 150, z + ux * 60, tx, H(tx, tz), tz); },
  far: () => { const [x, z] = along(-1300), [tx, tz] = along(400); g.setView(x, H(l.base.x, l.base.z) + 420, z, tx, H(tx, tz), tz); },
  // the whole mountain from above the valley
  overview: () => { const v = g.world.village; g.setView(v.x + 1500, H(v.x, v.z) + 1300, v.z + 1500, v.x - g.world.uphill.x * 700, H(v.x, v.z) + 250, v.z - g.world.uphill.z * 700); },
  // toward the sun, where its shafts are drawn
  sunward: () => { const [x, z] = along(-220); const s = g.env.sunDir; const n = Math.hypot(s.x, s.z) || 1; const y = H(l.base.x, l.base.z) + 150; g.setView(x - uz * 60, y, z + ux * 60, x - uz * 60 + (s.x / n) * 900, y + 900 * Math.min(0.5, s.y / n), z + ux * 60 + (s.z / n) * 900); },
};
window.__probe = (await import('/tools/perf/probe.js')).default();
const c = g.renderer.domElement;
return 'loaded in ' + loaded + ' ms; ' + c.width + ' by ' + c.height + ' pixels; ' + (g.U.season.value > 0.5 ? 'summer' : 'winter') + ', ' + g.clock.hour.toFixed(1) + ' h; ' + g.people.guests.length + ' visitors';
//// a frame on the graphics card, view by view (ms; calls and triangles of all passes)
const P = window.__probe;
P.stop();
const out = [];
for (const name of Object.keys(window.__views)) {
  window.__views[name]();
  for (let i = 0; i < 8; i++) P.one(null);
  out.push({ name, ...(await P.run(21)) });
}
P.go();
return P.show(out);
//// pass by pass, close and overview (a guide: the card overlaps passes)
const P = window.__probe;
P.stop();
const out = [];
for (const name of ['close', 'overview']) {
  window.__views[name]();
  for (let i = 0; i < 8; i++) P.one(null);
  out.push(name + '\n  ' + (await P.passes(14)).replace(/\n/g, '\n  '));
}
P.go();
return out.join('\n');
//// buffers sent a frame, and a frame with nothing timed
const P = window.__probe;
P.stop();
const out = [];
for (const name of ['close', 'overview']) {
  window.__views[name]();
  for (let i = 0; i < 8; i++) P.one(null);
  out.push(name + ': ' + Math.round((await P.bytes()) / 1024) + ' KB of buffers a frame; ' + (await P.flat(24)) + ' ms a frame sent as fast as they can be');
}
P.go();
return out.join('\n');
//// the game's own loop, frames a second (held to the screen's rate)
const P = window.__probe;
const out = [];
for (const name of ['close', 'overview']) {
  window.__views[name]();
  await window.wait(1200);
  out.push(name + ': ' + (await P.fps(4000)));
}
return out.join('\n');
