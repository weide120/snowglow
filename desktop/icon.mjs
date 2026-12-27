// Draws the game's icon (public/icon.svg) in the shape Mac app icons have, a rounded square with
// a margin round it, and writes desktop/icon.icns. Run again when the icon changes:
//   pnpm exec electron desktop/icon.mjs
import { BrowserWindow, app } from 'electron';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const svg = readFileSync(join(here, '..', 'public', 'icon.svg')).toString('base64');
// Apple's grid: on a 1024 canvas the square is 824 wide with corners of radius 185.4
const page = `<body style="margin:0;background:transparent"><div style="position:absolute;left:100px;top:100px;width:824px;height:824px;
  border-radius:185.4px;background:url(data:image/svg+xml;base64,${svg}) center/cover;box-shadow:0 12px 24px rgba(0,0,0,.28)"></div></body>`;

app.dock?.hide();
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1024, height: 1024, frame: false, transparent: true, webPreferences: { offscreen: true } });
  await win.loadURL(`data:text/html;base64,${Buffer.from(page).toString('base64')}`);
  await new Promise((r) => setTimeout(r, 500));
  const shot = (await win.webContents.capturePage()).resize({ width: 1024, height: 1024, quality: 'best' });
  const set = join(tmpdir(), 'snowglow.iconset');
  rmSync(set, { recursive: true, force: true });
  mkdirSync(set);
  const full = join(set, 'icon_512x512@2x.png');
  writeFileSync(full, shot.toPNG());
  for (const size of [16, 32, 128, 256, 512]) {
    execFileSync('sips', ['-z', String(size), String(size), full, '--out', join(set, `icon_${size}x${size}.png`)]);
    if (size < 512) execFileSync('sips', ['-z', String(size * 2), String(size * 2), full, '--out', join(set, `icon_${size}x${size}@2x.png`)]);
  }
  execFileSync('iconutil', ['-c', 'icns', set, '-o', join(here, 'icon.icns')]);
  rmSync(set, { recursive: true, force: true });
  app.quit();
});
