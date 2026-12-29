// Steps for tools/perf/drive.cjs: every saving in src/render/tune.ts on against off, on the starter
// resort, from four distances. Frames a second of the game's own loop, the graphics card's time for a
// frame, and whether the picture is the same. With the dev server running:
//   node_modules/.bin/electron tools/perf/drive.cjs "http://localhost:5273/?seed=7&save=0&speed=0&time=10&res=fixed" tools/perf/all.js <outDir>
// (add &season=summer for the grass). Readings swing with the heat of the machine and with whatever
// else is using the graphics card: read the two columns against each other, not against another day's.
//// load
const t0 = performance.now();
while (!(window.game && window.game.frames > 5) && performance.now() - t0 < 60000) await new Promise((r) => setTimeout(r, 100));
await new Promise((r) => setTimeout(r, 2500));
const g = window.game;
document.querySelector('#hud-panel .x')?.click();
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
};
// (two savings are read once, when the after-effects are built, and cannot be switched in a running page:
// tools/perf/probe.js `second` builds a pipeline without them)
window.__keys = Object.keys(g.tune).filter((k) => typeof g.tune[k] === 'boolean' && k !== 'leanStore' && k !== 'depthCopy');
window.__all = (on) => { for (const k of window.__keys) g.tune[k] = on; };
window.__probe = (await import('/tools/perf/probe.js')).default();
return 'loaded in ' + Math.round(performance.now() - t0) + ' ms; ' + g.renderer.domElement.width + ' by ' + g.renderer.domElement.height + ' pixels; ' + (g.U.season.value > 0.5 ? 'summer' : 'winter') + '; savings: ' + window.__keys.join(', ');
//// frames a second and the graphics card's time, every saving on against off
const g = window.game, P = window.__probe;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fps = async (ms) => { const f0 = g.frames, t = performance.now(); await wait(ms); return (g.frames - f0) / ((performance.now() - t) / 1000); };
const mid = (a) => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)];
const out = [];
for (const name of Object.keys(window.__views)) {
  window.__views[name]();
  window.__all(true);
  await wait(1200);
  const on = [], off = [];
  for (let k = 0; k < 3; k++) {
    window.__all(true); await wait(700); on.push(await fps(2200));
    window.__all(false); await wait(700); off.push(await fps(2200));
  }
  window.__all(true);
  P.stop();
  for (let i = 0; i < 6; i++) await P.frame(false);
  const r = await P.ab((x) => window.__all(x), 4, 6, 3);
  P.go();
  out.push(name + ': ' + mid(on).toFixed(1) + ' frames a second with the savings, ' + mid(off).toFixed(1) + ' without (' + Math.round((mid(on) / mid(off) - 1) * 100) + ' % more)\n  ' + r.replace(/\n/g, '\n  '));
}
return out.join('\n');
//// the picture, each saving on against off
const g = window.game, P = window.__probe;
P.stop();
const out = [];
const line = (d) => (d.max === 0 ? 'the same, pixel for pixel' : 'largest difference ' + d.max + ' of 255, ' + d.over8 + ' % of pixels by more than 8' + (d.box ? ', within rows ' + d.box[1] + ' to ' + d.box[3] + ' of ' + g.renderer.domElement.height : ''));
for (const name of Object.keys(window.__views)) {
  window.__views[name]();
  window.__all(true);
  for (let i = 0; i < 8; i++) await P.frame(false);
  const rows = [];
  for (const k of window.__keys) {
    const s = await P.same((on) => { g.tune[k] = on; });
    if (s.onOff.max > s.floor.max) rows.push('  ' + k + ': ' + line(s.onOff));
  }
  const s = await P.same((on) => window.__all(on));
  out.push(name + ': all on against all off: ' + line(s.onOff) + ' (two pictures of the same thing differ by ' + s.floor.max + ')' + (rows.length ? '\n' + rows.join('\n') : ''));
}
window.__all(true);
P.go();
return out.join('\n');
//// close, the savings on shot=close_on
window.__all(true);
window.__views.close();
await new Promise((r) => setTimeout(r, 1500));
return 'saved';
//// close, the savings off shot=close_off
window.__all(false);
await new Promise((r) => setTimeout(r, 1500));
window.__all(true);
return 'saved';
//// overview, the savings on shot=overview_on
window.__all(true);
window.__views.overview();
await new Promise((r) => setTimeout(r, 1500));
return 'saved';
//// overview, the savings off shot=overview_off
window.__all(false);
await new Promise((r) => setTimeout(r, 1500));
window.__all(true);
return 'saved';
