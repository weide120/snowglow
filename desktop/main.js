// The desktop game: one window showing the built game, with its own browser engine, so the
// picture is the same on every machine. The game itself is unchanged; it is served to the window
// from the files beside this one, under an address of its own, so that saves have a fixed home.
import { BrowserWindow, Menu, app, net, protocol, shell } from 'electron';
import { existsSync } from 'node:fs';
import { dirname, join, normalize, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
// packed, the built game lies beside this file; run from the repository, one folder up
const root = [join(here, 'dist'), join(here, '..', 'dist')].find((d) => existsSync(join(d, 'index.html')));
// The address and the folder of saves keep the game's first name, Alpenglow: a resort saved in
// the window before the game was renamed is found where it was.
const HOME = 'alpenglow://game/';

app.setName('Snowglow');
app.setPath('userData', join(app.getPath('appData'), 'Alpenglow'));
protocol.registerSchemesAsPrivileged([{ scheme: 'alpenglow', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

function serve(request) {
  const path = decodeURIComponent(new URL(request.url).pathname);
  const file = normalize(join(root, path.endsWith('/') ? `${path}index.html` : path));
  if (file !== root && !file.startsWith(root + sep)) return new Response(null, { status: 403 });
  return net.fetch(pathToFileURL(file).href).catch(() => new Response(null, { status: 404 }));
}

function menu() {
  return Menu.buildFromTemplate([
    { role: 'appMenu' },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [{ role: 'togglefullscreen' }, { type: 'separator' }, { role: 'reload' }, { role: 'toggleDevTools' }],
    },
    { role: 'windowMenu' },
  ]);
}

function open() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    title: 'Snowglow',
    backgroundColor: '#0d1420',
    webPreferences: { backgroundThrottling: false },
  });
  // links that lead out of the game open in the browser, not in the game's window
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(HOME)) event.preventDefault();
  });
  win.loadURL(HOME);
}

app.whenReady().then(() => {
  protocol.handle('alpenglow', serve);
  Menu.setApplicationMenu(menu());
  open();
});
// a game, not a document: closing the window ends it
app.on('window-all-closed', () => app.quit());
