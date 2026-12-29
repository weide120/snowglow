// Drives the dev page in a window of the project's own Electron: runs the steps of a script in the page,
// prints what each returns, and saves a picture of the window where a step asks for one. For measuring
// and for looking at the picture without a browser; with the dev server running:
//   node_modules/.bin/electron tools/perf/drive.cjs "http://localhost:5273/?seed=7&save=0&speed=0&res=fixed" <steps.js> <outDir>
// The steps file is cut at lines beginning with "//// "; the words after it name the step, and
// "shot=<name>" saves the window as <outDir>/<name>.png after the step has run. Each step is the body
// of an async function, is run in the page (the game is `window.game`) and returns what should be printed.
// With "in=frame" in its name a step runs in the page's first inner frame instead.
// The window is 1470 by 835 at two device pixels to one (another size with DRIVE_SIZE=700x900); it keeps its own profile in <outDir>/profile,
// so nothing of a played game is touched. tools/perf/all.js is a steps file: every saving on against off.
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const [url, stepsPath, outDir] = process.argv.slice(2);
app.setPath('userData', path.join(outDir, 'profile'));
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

const steps = [];
{
  let cur = null;
  for (const line of fs.readFileSync(stepsPath, 'utf8').split('\n')) {
    if (line.startsWith('//// ')) {
      cur = { name: line.slice(5).trim(), body: [] };
      steps.push(cur);
    } else if (cur) cur.body.push(line);
  }
}

app.whenReady().then(async () => {
  const [width, height] = (process.env.DRIVE_SIZE || '1470x835').split('x').map(Number);
  const win = new BrowserWindow({ width, height, useContentSize: true, show: false, webPreferences: { backgroundThrottling: false } });
  win.showInactive();
  win.webContents.on('console-message', (e) => {
    const level = e.level ?? '';
    const msg = e.message ?? '';
    if (level === 'error' || /error|exception/i.test(String(msg))) console.log('[page ' + level + '] ' + String(msg).slice(0, 400));
  });
  win.webContents.on('render-process-gone', (_e, d) => console.log('[page gone] ' + JSON.stringify(d)));
  try {
    await win.loadURL(url);
    for (const s of steps) {
      const t0 = Date.now();
      let out;
      try {
        // ("in=frame" in a step's name runs it in the page's first inner frame: a game embedded in another page)
        const where = /\bin=frame\b/.test(s.name) ? win.webContents.mainFrame.frames[0] : win.webContents;
        if (!where) throw new Error('the page has no inner frame');
        out = await where.executeJavaScript('(async () => {' + s.body.join('\n') + '\n})()', true);
      } catch (err) {
        out = 'THREW ' + String(err && err.message ? err.message : err).slice(0, 600);
      }
      console.log('=== ' + s.name + ' (' + (Date.now() - t0) + ' ms)\n' + (typeof out === 'string' ? out : JSON.stringify(out)));
      const m = /shot=(\S+)/.exec(s.name);
      if (m) {
        const img = await win.webContents.capturePage();
        fs.writeFileSync(path.join(outDir, m[1] + '.png'), img.toPNG());
      }
    }
  } catch (err) {
    console.log('HARNESS ' + String(err));
  }
  app.quit();
});
